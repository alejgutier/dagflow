import axios, { type AxiosRequestConfig } from "axios";
import { normalizeDownloadError } from "./errors";
import type {
  DashboardSummary,
  DashboardBootstrap,
  DagflowSettings,
  DagflowSettingsResponse,
  DagflowProjectAzureSyncResult,
  DagflowProjectImportPreview,
  DagflowProjectResourceMappings,
  WorkflowExportExclusions,
  WorkflowExportFiles,
  ExecutionCanvas,
  AdminAuditLog,
  AdminBulkUserCreateResult,
  AdminRequest,
  AtlasDesktopSession,
  AtlasYamlInspect,
  AtlasYamlPickFile,
  AtlasYamlRender,
  AdminUser,
  BackupAzurePayload,
  BackupAzurePublishResult,
  BackupImportResult,
  BackupInspection,
  BackupStatus,
  Execution,
  ExecutionBulkDeleteResult,
  ExecutionDetail,
  ExecutionHistory,
  ExecutionKind,
  ExecutionStatus,
  ExactRecoveryPlan,
  ExecutionRecovery,
  RecoveryCreateResponse,
  WorkflowRecoveryPolicy,
  ExecutionLog,
  EtlCacheCompactLegacyResult,
  EtlCacheFileDeleteResult,
  EtlRuntimeState,
  EtlCacheInventory,
  EtlCacheOverview,
  DevelopmentConsole,
  SemanticPlan,
  DatasetTransformRecipe,
  DatasetTransformResult,
  EtlSchema,
  EtlPreview,
  EnterpriseReadiness,
  NodeXCom,
  NodeExecution,
  SystemDiagnostics,
  SystemInfo,
  ExecutionPool,
  ExecutionQueue,
  GlobalVariable,
  IntegrationConnection,
  ModelScoringDiagnostic,
  Project,
  ProjectDirectoryBrowse,
  ProjectDirectoryPick,
  LocalPythonCompileResult,
  LocalPythonFile,
  ProjectPrepareResult,
  PythonPackageInstallResult,
  PythonPackageListResult,
  ProjectOverview,
  ProjectSourceStatus,
  ProjectOrchestrator,
  ProjectOrchestratorFile,
  ProjectOrchestratorTree,
  ProjectSourceSearchRequest,
  ProjectSourceSearchResult,
  ProjectSourceMatch,
  ProjectSourceReplaceResult,
  ProjectSourceUndoInfo,
  ProjectSourceRevision,
  ProjectOrchestratorTreeFile,
  ProjectOrchestratorTreeMutation,
  ProjectOrchestratorSource,
  ProjectOrchestratorSourceValidation,
  ProjectOrchestratorSqlFragment,
  ProjectOrchestratorStudio,
  PythonOperationMap,
  QueryLzExplainResult,
  QueryLzTableColumnsResult,
  QueryLzTablePartitionsResult,
  Schedule,
  ScheduleBackfillRequest,
  ScheduleActivity,
  PreviousSuccessfulExecution,
  ScheduleBackfillResponse,
  ScheduleCalendarEvent,
  MyRequestsSummary,
  Secret,
  SecretVaultSnapshot,
  SecretVaultStatus,
  SecretUsage,
  ResourceConfiguration,
  ResourceKind,
  CdpCmlJob,
  CdpCmlProjectFile,
  CdpCmlProject,
  Workflow,
  WorkflowActiveExecution,
  WorkflowDetail,
  WorkflowSensor,
  WorkflowSensorSummary,
  WorkflowSensorOutput,
  WorkflowVersion,
  WorkflowVersionSnapshot,
  CanvasNoteIn,
  WorkflowPermission,
  WorkflowPreflight,
  WorkflowTemplate,
  WorkflowTrigger,
  EdgeIn,
  NodeIn,
  NodeType,
  PresenceState,
  UiBootstrap,
  WorkflowEditorBootstrap,
  WorkflowIndexBootstrap,
  ExecutionAgentPlatformPayload,
  ExecutionCapsulePayload,
  ExecutionDatasetsPayload,
  ExecutionTelemetryPayload,
} from "./types";
import { clearAuth, setStoredUser, setToken, type AuthUser } from "./auth";
import { isTunneledAccess } from "./networkProfile";
import { publishSecretChange } from "./secretChanges";
import { queueWorkflowGraphSave } from "./workflowSaveQueue";
import { isWorkflowEditConflict, type WorkflowRevisionGuard } from "./workflowRevision";
import { desktopApiToken } from "./desktopAccess";

const tunneledAccess = isTunneledAccess();
const API_TIMEOUT_MS = tunneledAccess ? 16_000 : 45_000;
const AUTH_TIMEOUT_MS = tunneledAccess ? 16_000 : 30_000;
const AUTH_CONFIG_TIMEOUT_MS = tunneledAccess ? 8_000 : 10_000;
const GET_CACHE_MS = tunneledAccess ? 10 * 60_000 : 0;
const LIVE_GET_CACHE_MS = tunneledAccess ? 8_000 : 0;
const SHORT_GET_CACHE_MS = tunneledAccess ? 5 * 60_000 : 0;
const getCache = new Map<string, { data: unknown; expiresAt: number }>();
const getInflight = new Map<string, Promise<unknown>>();
let getCacheGeneration = 0;
const TUNNEL_GET_CONCURRENCY = 4;
const SESSION_GET_CACHE_PREFIX = "dagflow:tunnel-get:v1:";
const UI_BOOTSTRAP_SNAPSHOT_KEY = "dagflow:tunnel-ui-bootstrap:v1";
const WORKFLOW_EDITOR_SNAPSHOT_PREFIX = "dagflow:workflow-editor-bootstrap:v1:";
const WORKFLOW_EDITOR_SNAPSHOT_MAX_AGE_MS = 12 * 60 * 60_000;
const WORKFLOW_EDITOR_LIVE_SNAPSHOT_MAX_AGE_MS = 15_000;
const WORKFLOW_EDITOR_LIVE_STATUSES = new Set(["pending", "queued", "running", "paused"]);
const SESSION_GET_CACHE_MS = tunneledAccess ? 30 * 60_000 : 0;
const SESSION_STALE_FALLBACK_MS = tunneledAccess ? 3 * 60 * 60_000 : 0;
let activeTunnelGets = 0;
const tunnelGetQueue: Array<() => void> = [];

function clearGetCache() {
  getCacheGeneration += 1;
  getCache.clear();
  getInflight.clear();
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.removeItem(UI_BOOTSTRAP_SNAPSHOT_KEY);
      const workflowSnapshotKeys: string[] = [];
      for (let index = 0; index < window.sessionStorage.length; index += 1) {
        const key = window.sessionStorage.key(index);
        if (key?.startsWith(WORKFLOW_EDITOR_SNAPSHOT_PREFIX)) workflowSnapshotKeys.push(key);
      }
      workflowSnapshotKeys.forEach((key) => window.sessionStorage.removeItem(key));
    } catch {
      // UI bootstrap snapshot is an optimization only.
    }
  }
  if (typeof navigator !== "undefined") {
    try {
      navigator.serviceWorker?.controller?.postMessage({ type: "DAGFLOW_CLEAR_API_CACHE" });
    } catch {
      // Service worker cache is an optimization only.
    }
  }
  if (!tunneledAccess || typeof window === "undefined") return;
  try {
    const keys: string[] = [];
    for (let i = 0; i < window.sessionStorage.length; i += 1) {
      const key = window.sessionStorage.key(i);
      if (key?.startsWith(SESSION_GET_CACHE_PREFIX)) keys.push(key);
    }
    keys.forEach((key) => window.sessionStorage.removeItem(key));
  } catch {
    // Session cache is an optimization only.
  }
}

export function readWorkflowEditorBootstrapSnapshot(
  workflowId: number,
): WorkflowEditorBootstrap | undefined {
  if (typeof window === "undefined" || !Number.isFinite(workflowId) || workflowId <= 0) return undefined;
  try {
    const raw = window.sessionStorage.getItem(`${WORKFLOW_EDITOR_SNAPSHOT_PREFIX}${workflowId}`);
    if (!raw) return undefined;
    const cached = JSON.parse(raw) as { data?: WorkflowEditorBootstrap; storedAt?: number };
    const ageMs = Date.now() - Number(cached.storedAt || 0);
    const containsLiveExecution = cached.data?.executions?.some((execution) =>
      WORKFLOW_EDITOR_LIVE_STATUSES.has(String(execution.status)),
    );
    if (
      !cached.data ||
      cached.data.contract !== "dagflow.workflow_editor_bootstrap.v1" ||
      cached.data.workflow?.development_mode ||
      Number(cached.data.workflow?.id) !== workflowId ||
      !cached.storedAt ||
      ageMs > (containsLiveExecution
        ? WORKFLOW_EDITOR_LIVE_SNAPSHOT_MAX_AGE_MS
        : WORKFLOW_EDITOR_SNAPSHOT_MAX_AGE_MS)
    ) {
      window.sessionStorage.removeItem(`${WORKFLOW_EDITOR_SNAPSHOT_PREFIX}${workflowId}`);
      return undefined;
    }
    return cached.data;
  } catch {
    return undefined;
  }
}

function writeWorkflowEditorBootstrapSnapshot(data: WorkflowEditorBootstrap) {
  if (typeof window === "undefined" || !Number.isFinite(data.workflow?.id) || data.workflow.development_mode) return;
  try {
    const current = readWorkflowEditorBootstrapSnapshot(data.workflow.id);
    const currentGeneratedAt = Date.parse(current?.generated_at ?? "");
    const nextGeneratedAt = Date.parse(data.generated_at ?? "");
    if (
      Number.isFinite(currentGeneratedAt) &&
      Number.isFinite(nextGeneratedAt) &&
      currentGeneratedAt > nextGeneratedAt
    ) {
      return;
    }
    window.sessionStorage.setItem(
      `${WORKFLOW_EDITOR_SNAPSHOT_PREFIX}${data.workflow.id}`,
      JSON.stringify({ data, storedAt: Date.now() }),
    );
  } catch {
    // Snapshot persistence is best-effort; React Query and SSE remain authoritative.
  }
}

function scheduleGet<T>(request: () => Promise<T>): Promise<T> {
  if (!tunneledAccess) return request();
  return new Promise<T>((resolve, reject) => {
    const run = () => {
      activeTunnelGets += 1;
      request()
        .then(resolve, reject)
        .finally(() => {
          activeTunnelGets = Math.max(0, activeTunnelGets - 1);
          const next = tunnelGetQueue.shift();
          if (next) next();
        });
    };
    if (activeTunnelGets < TUNNEL_GET_CONCURRENCY) {
      run();
    } else {
      tunnelGetQueue.push(run);
    }
  });
}

function stableParamValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableParamValue);
  if (value && typeof value === "object") {
    return Object.keys(value as Record<string, unknown>)
      .sort()
      .reduce((acc, key) => {
        acc[key] = stableParamValue((value as Record<string, unknown>)[key]);
        return acc;
      }, {} as Record<string, unknown>);
  }
  return value;
}

function getCacheKey(url: string, config?: AxiosRequestConfig) {
  return JSON.stringify({
    url,
    params: stableParamValue(config?.params ?? null),
  });
}

function readSessionGetCache<T>(key: string, allowStale = false): T | null {
  if (!tunneledAccess || SESSION_GET_CACHE_MS <= 0 || typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(`${SESSION_GET_CACHE_PREFIX}${key}`);
    if (!raw) return null;
    const cached = JSON.parse(raw) as { data: T; expiresAt: number; storedAt?: number };
    if (!cached || cached.expiresAt <= Date.now()) {
      const storedAt = Number(cached?.storedAt ?? 0);
      if (!allowStale || !storedAt || Date.now() - storedAt > SESSION_STALE_FALLBACK_MS) {
        window.sessionStorage.removeItem(`${SESSION_GET_CACHE_PREFIX}${key}`);
        return null;
      }
      return cached.data;
    }
    return cached.data;
  } catch {
    return null;
  }
}

function writeSessionGetCache(key: string, data: unknown, cacheMs: number) {
  if (!tunneledAccess || SESSION_GET_CACHE_MS <= 0 || cacheMs <= 0 || typeof window === "undefined") return;
  try {
    const ttl = cacheMs;
    window.sessionStorage.setItem(
      `${SESSION_GET_CACHE_PREFIX}${key}`,
      JSON.stringify({ data, expiresAt: Date.now() + ttl, storedAt: Date.now() }),
    );
  } catch {
    // Browser storage may be disabled or full; network cache still works.
  }
}

function readUiBootstrapSnapshot(): UiBootstrap | null {
  if (!tunneledAccess || typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(UI_BOOTSTRAP_SNAPSHOT_KEY);
    if (!raw) return null;
    const cached = JSON.parse(raw) as { data: UiBootstrap; expiresAt: number };
    if (!cached?.data || cached.expiresAt <= Date.now()) {
      window.sessionStorage.removeItem(UI_BOOTSTRAP_SNAPSHOT_KEY);
      return null;
    }
    return cached.data;
  } catch {
    return null;
  }
}

function writeUiBootstrapSnapshot(data: UiBootstrap) {
  if (!tunneledAccess || typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(
      UI_BOOTSTRAP_SNAPSHOT_KEY,
      JSON.stringify({ data, expiresAt: Date.now() + SESSION_GET_CACHE_MS }),
    );
  } catch {
    // Browser storage may be disabled or full.
  }
}

function hasMeaningfulParams(config?: AxiosRequestConfig, allowedKeys: string[] = []) {
  const params = (config?.params ?? {}) as Record<string, unknown>;
  return Object.entries(params).some(([key, value]) => {
    if (allowedKeys.includes(key)) return false;
    return value !== undefined && value !== null && value !== "";
  });
}

function readBootstrapBackedGet<T>(url: string, config?: AxiosRequestConfig): T | null {
  const snapshot = readUiBootstrapSnapshot();
  if (!snapshot) return null;
  if (url === "/dashboard/bootstrap" && snapshot.dashboard_bootstrap) return snapshot.dashboard_bootstrap as T;
  if (url === "/workflows" && !hasMeaningfulParams(config)) return snapshot.workflows as T;
  if (url === "/projects" && !hasMeaningfulParams(config)) return snapshot.projects as T;
  if (url === "/schedules" && !hasMeaningfulParams(config)) return snapshot.schedules as T;
  if (url === "/integration-connections" && !hasMeaningfulParams(config)) return snapshot.connections as T;
  if (url === "/secrets" && !hasMeaningfulParams(config)) return snapshot.secrets as T;
  if (url === "/variables" && !hasMeaningfulParams(config) && Array.isArray(snapshot.variables)) {
    return snapshot.variables as T;
  }
  if (url === "/secrets/vault-status" && !hasMeaningfulParams(config)) return snapshot.vault_status as T;
  if (url === "/secrets/vault" && !hasMeaningfulParams(config)) {
    return { secrets: snapshot.secrets, status: snapshot.vault_status } as T;
  }
  if (url === "/executions" && !hasMeaningfulParams(config, ["limit", "workflow_id"])) {
    const params = (config?.params ?? {}) as Record<string, unknown>;
    if (!params.workflow_id) return snapshot.executions as T;
  }
  return null;
}

export const api = axios.create({
  baseURL: "/api",
  timeout: API_TIMEOUT_MS,
  headers: { "Content-Type": "application/json" },
  withCredentials: true,
});

const CACHE_NEUTRAL_MUTATION_PATHS = new Set<string>();

function mutationPathFromUrl(url?: string) {
  const raw = String(url ?? "");
  try {
    return new URL(raw, "http://dagflow.local").pathname.replace(/^\/api(?=\/)/, "");
  } catch {
    return raw.split("?")[0].replace(/^\/api(?=\/)/, "");
  }
}

function shouldClearGetCacheForMutation(config?: AxiosRequestConfig) {
  const method = String(config?.method ?? "get").toLowerCase();
  if (method === "get") return false;
  return !CACHE_NEUTRAL_MUTATION_PATHS.has(mutationPathFromUrl(config?.url));
}

api.interceptors.request.use((config) => {
  const desktopToken = desktopApiToken();
  if (desktopToken && config.baseURL === "/api" && /^\/(?![/\\])/.test(config.url ?? "")) {
    config.headers.set("X-Dagflow-Desktop", desktopToken);
  }
  if (shouldClearGetCacheForMutation(config)) clearGetCache();
  return config;
});

// Auto-logout on 401
api.interceptors.response.use(
  (resp) => {
    // A read can start while a PATCH is still committing. Invalidate again
    // after success so its late response cannot repopulate pre-update data.
    if (shouldClearGetCacheForMutation(resp.config)) clearGetCache();
    return resp;
  },
  (error) => {
    if (error?.response?.status === 401) {
      clearGetCache();
      clearAuth();
    }
    return Promise.reject(error);
  },
);

function attachmentFilename(
  contentDisposition: unknown,
  fallback: string,
): string {
  if (typeof contentDisposition !== "string") return fallback;

  const encodedMatch = contentDisposition.match(
    /filename\*\s*=\s*(?:UTF-8'')?([^;]+)/i,
  );
  const plainMatch = contentDisposition.match(
    /filename\s*=\s*(?:"([^"]+)"|([^;]+))/i,
  );
  const rawName = encodedMatch?.[1] ?? plainMatch?.[1] ?? plainMatch?.[2];
  if (!rawName) return fallback;

  let decodedName = rawName.trim().replace(/^['"]|['"]$/g, "");
  try {
    decodedName = decodeURIComponent(decodedName);
  } catch {
    // Keep the server-provided ASCII filename when it is not URI encoded.
  }

  const basename = decodedName.replace(/\\/g, "/").split("/").pop()?.trim();
  return basename && !/[\r\n]/.test(basename) ? basename : fallback;
}

async function apiGet<T>(
  url: string,
  config?: AxiosRequestConfig,
  cacheMs = GET_CACHE_MS,
  attempt = 0,
): Promise<T> {
  if (/^\/(?:secrets(?:\/|$)|cdp\/)/.test(url)) {
    return scheduleGet(() => api.get<T>(url, { ...config,
      headers: { ...config?.headers, "Cache-Control": "no-store", Pragma: "no-cache" },
    })).then((response) => response.data);
  }
  const generation = getCacheGeneration;
  const key = getCacheKey(url, config);
  const canCache = tunneledAccess && cacheMs > 0;
  const retryFresh = (): Promise<T> => {
    if (attempt >= 3) throw new Error("La configuración cambió mientras se cargaba. Actualiza la vista e intenta nuevamente.");
    return apiGet<T>(url, config, cacheMs, attempt + 1);
  };
  const start = (fallback?: T): Promise<T> => {
    const pending = getInflight.get(key);
    if (pending) return pending as Promise<T>;
    const request: Promise<T> = scheduleGet(() => api.get<T>(url, config))
      .then((response) => {
        if (generation !== getCacheGeneration) return retryFresh();
        if (canCache) {
          if (url === "/ui/bootstrap") writeUiBootstrapSnapshot(response.data as UiBootstrap);
          getCache.set(key, { data: response.data, expiresAt: Date.now() + cacheMs });
          writeSessionGetCache(key, response.data, cacheMs);
        }
        return response.data;
      }, (error) => {
        // Cancellation and authorization failures must never be hidden behind
        // a successful older response or an authentication retry loop.
        // Handle only this HTTP request's rejection: catching a retry's error
        // here would restart exhausted retries from each older generation.
        if (axios.isCancel(error) || config?.signal?.aborted || [401, 403].includes(error?.response?.status)) throw error;
        if (generation !== getCacheGeneration) return retryFresh();
        const stale = canCache ? (fallback ?? readSessionGetCache<T>(key, true)) : null;
        if (stale !== null && stale !== undefined) {
          getCache.set(key, { data: stale, expiresAt: Date.now() + Math.min(cacheMs, 15_000) });
          return stale;
        }
        throw error;
      })
      .finally(() => {
        // An older request must not remove a newer generation's in-flight entry.
        if (getInflight.get(key) === request) getInflight.delete(key);
      });
    getInflight.set(key, request);
    return request;
  };
  if (!canCache) return start();
  const now = Date.now();
  const cached = getCache.get(key);
  if (cached && cached.expiresAt > now) {
    if (url === "/ui/bootstrap") writeUiBootstrapSnapshot(cached.data as UiBootstrap);
    return cached.data as T;
  }
  const sessionCached = readSessionGetCache<T>(key);
  if (sessionCached !== null) {
    if (url === "/ui/bootstrap") writeUiBootstrapSnapshot(sessionCached as UiBootstrap);
    getCache.set(key, { data: sessionCached, expiresAt: now + cacheMs });
    return sessionCached;
  }
  const bootstrapBacked = readBootstrapBackedGet<T>(url, config);
  if (bootstrapBacked !== null) {
    getCache.set(key, { data: bootstrapBacked, expiresAt: now + Math.max(cacheMs, SHORT_GET_CACHE_MS) });
    return bootstrapBacked;
  }
  const stale = readSessionGetCache<T>(key, true);
  if (stale !== null && !url.startsWith("/auth/")) {
    getCache.set(key, { data: stale, expiresAt: now + Math.min(Math.max(cacheMs, 15_000), 60_000) });
    void start(stale).catch(() => undefined);
    return stale;
  }
  return start();
}

// ---------- Auth ----------
type AuthTokenResponse = {
  access_token: string;
  token_type: string;
  user?: AuthUser;
};

export function apiErrorMessage(error: unknown, fallback: string) {
  const anyError = error as any;
  if (anyError?.code === "ECONNABORTED" || /timeout/i.test(String(anyError?.message ?? ""))) {
    return "Dagflow tardó más de lo esperado. Intenta de nuevo en unos segundos.";
  }
  if (!anyError?.response) {
    return "No se pudo conectar con Dagflow. Revisa tu conexión e intenta de nuevo.";
  }
  const status = anyError.response.status;
  if (status === 401) return "Usuario o contraseña incorrectos.";
  if (status === 403) return "Tu usuario no tiene permiso para iniciar sesión.";
  if (status >= 500) {
    return "Dagflow tuvo un problema al procesar la solicitud. Intenta de nuevo; si continúa, avisa al responsable del entorno.";
  }
  const detail = anyError?.response?.data?.detail;
  if (typeof detail === "string" && detail.trim()) return detail;
  return fallback;
}

async function authUserFromTokenResponse(response: AuthTokenResponse) {
  if (response.user) return response.user;
  try {
    return await AuthApi.me();
  } catch {
    clearAuth();
    throw new Error(
      "La sesión fue aceptada, pero el navegador no pudo finalizar el ingreso. Recarga la página e intenta de nuevo.",
    );
  }
}

function localAuthDisabled(): never {
  throw new Error("El login esta deshabilitado en Dagflow local.");
}

async function localAuthDisabledAsync<T>(): Promise<T> {
  localAuthDisabled();
}

export const AuthApi = {
  register: (_data: { username: string; password: string; full_name?: string | null }) =>
    localAuthDisabledAsync<AuthUser>(),
  login: (_data: { username: string; password: string }) => localAuthDisabledAsync<AuthUser>(),
  ssoConfig: () =>
    apiGet<{ enabled: boolean; provider: string }>(
      "/auth/sso/config",
      {
        timeout: AUTH_CONFIG_TIMEOUT_MS,
      },
      tunneledAccess ? 5 * 60_000 : 30_000,
    ),
  ssoStart: (_returnTo: string) =>
    localAuthDisabledAsync<{ authorization_url: string }>(),
  ssoCallback: (_data: { code: string; state: string }) =>
    localAuthDisabledAsync<{ user: AuthUser; return_to: string }>(),
  me: () => apiGet<AuthUser>("/auth/me", { timeout: AUTH_TIMEOUT_MS }, LIVE_GET_CACHE_MS),
  runtimeToken: () => localAuthDisabledAsync<string>(),
  logout: async () => {
    try {
      await api.post("/auth/logout");
    } catch {
      // Local UI state must still be cleared even if the backend is unreachable.
    } finally {
      clearAuth();
    }
  },
  revokeAllSessions: () =>
    localAuthDisabledAsync<{ session_version: number; last_session_revoked_at: string }>(),
};

async function disabledModuleAsync<T>(moduleName: string): Promise<T> {
  throw new Error(`${moduleName} esta deshabilitado en Dagflow local.`);
}

// ---------- Admin ----------
export const AdminApi = {
  heartbeat: () => disabledModuleAsync<{ ok: boolean }>("Admin"),
  users: () => disabledModuleAsync<AdminUser[]>("Admin"),
  audit: (_params?: {
    limit?: number;
    actor_user_id?: number;
    entity_type?: string;
    status_code?: number;
  }) => disabledModuleAsync<AdminAuditLog[]>("Admin"),
  createUser: (_data: {
    username: string;
    password: string;
    full_name?: string | null;
    role?: string;
    is_superuser?: boolean;
    is_active?: boolean;
  }) => disabledModuleAsync<AdminUser>("Admin"),
  bulkCreateUsers: (_data: {
    users: Array<{
      username: string;
      password: string;
      full_name?: string | null;
      role?: string;
      is_superuser?: boolean;
      is_active?: boolean;
    }>;
  }) => disabledModuleAsync<AdminBulkUserCreateResult>("Admin"),
  sendUserCredentials: (_data: {
    username: string;
    password: string;
    recipient_email: string;
  }) => disabledModuleAsync<{ ok: boolean }>("Admin"),
  updateUser: (
    _id: number,
    _data: { role?: string; is_superuser?: boolean; is_active?: boolean },
  ) => disabledModuleAsync<AdminUser>("Admin"),
  revokeUserSessions: (_id: number) => disabledModuleAsync<AdminUser>("Admin"),
  deleteUser: (_id: number, _confirmation: string) => disabledModuleAsync<void>("Admin"),
  requests: (_status?: string) => disabledModuleAsync<AdminRequest[]>("Admin"),
  pendingRequestsCount: () =>
    disabledModuleAsync<{ pending: number }>("Admin"),
  approveRequest: (
    _id: number,
    _comment?: string | null,
    _resourceMapping?: {
      projects?: Record<string, number>;
      connections?: Record<string, number>;
      secrets?: Record<string, number>;
    } | null,
  ) => disabledModuleAsync<AdminRequest>("Admin"),
  rejectRequest: (_id: number, _comment?: string | null) =>
    disabledModuleAsync<AdminRequest>("Admin"),
  cancelRequest: (_id: number, _comment?: string | null) =>
    disabledModuleAsync<AdminRequest>("Admin"),
};

// ---------- User Requests ----------
export const RequestsApi = {
  list: (_status?: string) => disabledModuleAsync<AdminRequest[]>("Solicitudes"),
  summary: () => disabledModuleAsync<MyRequestsSummary>("Solicitudes"),
  get: (_id: number) => disabledModuleAsync<AdminRequest>("Solicitudes"),
  cancel: (_id: number, _comment?: string | null) =>
    disabledModuleAsync<AdminRequest>("Solicitudes"),
};

// ---------- Integration Connections ----------
type IntegrationConnectionHealthResult = {
  id?: number;
  ok: boolean;
  status: string;
  message: string;
  latency_ms: number;
  checked_at: string;
};

export const IntegrationConnectionsApi = {
  list: () =>
    apiGet<IntegrationConnection[]>("/integration-connections"),
  create: (data: Partial<IntegrationConnection> & { client_secret?: string }) =>
    api.post<IntegrationConnection>("/integration-connections", data).then((r) => r.data),
  update: (id: number, data: Partial<IntegrationConnection> & { client_secret?: string }) =>
    api.patch<IntegrationConnection>(`/integration-connections/${id}`, data).then((r) => r.data),
  remove: (id: number) =>
    api.delete(`/integration-connections/${id}`).then(() => undefined),
  test: async (id: number) => {
    return api
      .post<IntegrationConnectionHealthResult>(
        `/integration-connections/${id}/test`,
      )
      .then((r) => r.data);
  },
  explainQueryLz: (id: number, data: { sql: string; timeout_seconds?: number }) =>
    api
      .post<QueryLzExplainResult>(`/integration-connections/${id}/query-lz/explain`, data)
      .then((r) => r.data),
  queryLzTableColumns: (id: number, data: { table: string; timeout_seconds?: number }) =>
    api
      .post<QueryLzTableColumnsResult>(`/integration-connections/${id}/query-lz/table-columns`, data)
      .then((r) => r.data),
  queryLzTablePartitions: (id: number, data: { table: string; timeout_seconds?: number; max_values?: number }) =>
    api
      .post<QueryLzTablePartitionsResult>(`/integration-connections/${id}/query-lz/table-partitions`, data)
      .then((r) => r.data),
  healthChecks: async () => {
    return api
      .post<IntegrationConnectionHealthResult[]>(
        "/integration-connections/health-checks",
      )
      .then((r) => r.data);
  },
  odbcDsns: () =>
    api
      .get<{
        available: boolean;
        dsns: string[];
        all_dsns?: string[];
        detail?: string;
        driver?: string;
      }>(
        "/integration-connections/odbc-dsns",
      )
      .then((r) => r.data),
};

// ---------- Secrets ----------
export function clearSecretReadCaches() { clearGetCache(); }
function secretMutationCommitted<T>(result: T): T {
  clearGetCache();
  publishSecretChange();
  return result;
}
export const ResourceConfigurationApi = {
  inspect: (kind: ResourceKind, id: number, signal?: AbortSignal) =>
    apiGet<ResourceConfiguration>(`/resource-configuration/${kind}/${id}`, { signal }, 0),
  usage: (kind: ResourceKind, id: number, signal?: AbortSignal) =>
    apiGet<ResourceConfiguration>(`/resource-configuration/${kind}/${id}`, { params: { usage_only: true }, signal }, 0),
};

export const SecretsApi = {
  list: () => apiGet<Secret[]>("/secrets"),
  vault: () => apiGet<SecretVaultSnapshot>("/secrets/vault", undefined, SHORT_GET_CACHE_MS),
  status: () =>
    apiGet<SecretVaultStatus>(
      "/secrets/vault-status",
      undefined,
      SHORT_GET_CACHE_MS,
    ),
  create: (data: {
    name: string;
    value: string;
    description?: string | null;
    is_active?: boolean;
  }) => api.post<Secret>("/secrets", data).then((r) => secretMutationCommitted(r.data)),
  update: (
    id: number,
    data: {
      name?: string;
      value?: string;
      description?: string | null;
      is_active?: boolean;
    },
  ) => api.patch<Secret>(`/secrets/${id}`, data).then((r) => secretMutationCommitted(r.data)),
  usage: (id: number) => apiGet<SecretUsage[]>(`/secrets/${id}/usage`),
  remove: (id: number) => api.delete(`/secrets/${id}`).then(() => secretMutationCommitted(undefined)),
};

// ---------- CDP / Cloudera AI ----------
export const CdpApi = {
  cmlProjects: (params: { cml_host: string; api_key_secret_id: number }) =>
    apiGet<CdpCmlProject[]>("/cdp/cml/projects", { params }, SHORT_GET_CACHE_MS),
  cmlProjectJobs: (params: {
    cml_host: string;
    api_key_secret_id: number;
    project_id: string;
    project_name?: string;
  }) => apiGet<CdpCmlJob[]>("/cdp/cml/project-jobs", { params }, SHORT_GET_CACHE_MS),
  cmlJobs: (params: { cml_host: string; api_key_secret_id: number }) =>
    apiGet<CdpCmlJob[]>("/cdp/cml/jobs", { params }, SHORT_GET_CACHE_MS),
  cmlProjectFile: (params: {
    cml_host: string;
    api_key_secret_id: number;
    project_id: string;
    file_path: string;
  }) => apiGet<CdpCmlProjectFile>("/cdp/cml/project-file", { params }, SHORT_GET_CACHE_MS),
  saveCmlProjectFile: (data: {
    cml_host: string;
    api_key_secret_id: number;
    project_id: string;
    file_path: string;
    content: string;
    overwrite?: boolean;
  }) => api.put<CdpCmlProjectFile>("/cdp/cml/project-file", data).then((r) => r.data),
};

// ---------- Atlas Generator YAML ----------
export const AtlasYamlApi = {
  inspect: (data: { yaml_path?: string | null; yaml_text?: string | null }) =>
    api.post<AtlasYamlInspect>("/atlas-yaml/inspect", data).then((r) => r.data),
  render: (data: {
    yaml_path?: string | null;
    yaml_text?: string | null;
    selected_modules?: string[];
    selected_features?: Record<string, string[]>;
    feature_overrides?: Record<string, Record<string, unknown>>;
  }) => api.post<AtlasYamlRender>("/atlas-yaml/render", data).then((r) => r.data),
  overwrite: (data: { yaml_path: string; yaml_text: string }) =>
    api.post<{ ok: boolean; path: string; bytes: number }>("/atlas-yaml/overwrite", data).then((r) => r.data),
  pickFile: (initialPath?: string | null) =>
    api
      .post<AtlasYamlPickFile>("/atlas-yaml/pick-file", null, {
        params: initialPath ? { initial_path: initialPath } : undefined,
        timeout: 310_000,
      })
      .then((r) => r.data),
  launchDesktop: (data: {
    python_executable?: string | null;
    yaml_path?: string | null;
    workspace_directory?: string | null;
  }) => api.post<AtlasDesktopSession>("/atlas-yaml/desktop/launch", data, { timeout: 750_000 }).then((r) => r.data),
  desktopStatus: (sessionId: string) =>
    api.get<AtlasDesktopSession>(`/atlas-yaml/desktop/${encodeURIComponent(sessionId)}`).then((r) => r.data),
};

// ---------- Projects ----------
function outputPathParts(initialPath?: string | null, extension?: string | null) {
  const ext = String(extension ?? "").replace(/^\./, "");
  const fallbackName = `output${ext ? `.${ext}` : ""}`;
  const raw = String(initialPath ?? "").trim();
  const normalized = raw || fallbackName;
  const slash = Math.max(normalized.lastIndexOf("/"), normalized.lastIndexOf("\\"));
  const directory = slash >= 0 ? normalized.slice(0, slash) : "";
  let filename = slash >= 0 ? normalized.slice(slash + 1) : normalized;
  if (!filename) filename = fallbackName;
  if (ext && !filename.toLowerCase().endsWith(`.${ext.toLowerCase()}`)) {
    filename = `${filename}.${ext}`;
  }
  return { directory, filename };
}

function joinLocalPath(directory: string, filename: string) {
  if (!directory) return filename;
  const separator = directory.includes("\\") && !directory.includes("/") ? "\\" : "/";
  return `${directory.replace(/[\\/]+$/, "")}${separator}${filename}`;
}

export const ProjectsApi = {
  list: () => apiGet<Project[]>("/projects"),
  overview: () => apiGet<ProjectOverview>("/projects/overview", undefined, 0),
  get: (id: number) => apiGet<Project>(`/projects/${id}`),
  browseDirectories: (path?: string | null) =>
    api
      .get<ProjectDirectoryBrowse>("/projects/browse-directories", {
        params: path ? { path } : undefined,
      })
      .then((r) => r.data),
  pickDirectory: (initialPath?: string | null) =>
    api
      .post<ProjectDirectoryPick>("/projects/pick-directory", null, {
        params: initialPath ? { initial_path: initialPath } : undefined,
        timeout: 310_000,
      })
      .then((r) => r.data),
  pickPythonFile: (initialPath?: string | null) =>
    api
      .post<ProjectDirectoryPick>("/projects/pick-python-file", null, {
        params: initialPath ? { initial_path: initialPath } : undefined,
        timeout: 310_000,
      })
      .then((r) => r.data),
  readPythonFile: (path: string) =>
    api
      .get<LocalPythonFile>("/projects/python-file", {
        params: { path },
      })
      .then((r) => r.data),
  savePythonFile: (data: { path: string; content: string }) =>
    api.put<LocalPythonFile>("/projects/python-file", data).then((r) => r.data),
  compilePythonFile: (data: { path: string; content: string }) =>
    api.post<LocalPythonCompileResult>("/projects/python-file/compile", data).then((r) => r.data),
  installPythonPackages: (data: { packages: string[]; upgrade?: boolean }) =>
    api
      .post<PythonPackageInstallResult>("/projects/python-packages/install", data, { timeout: 930_000 })
      .then((r) => r.data),
  listPythonPackages: () =>
    api
      .get<PythonPackageListResult>("/projects/python-packages", { timeout: 70_000 })
      .then((r) => r.data),
  pickFile: (initialPath?: string | null, extensions?: string[], multiple = false) =>
    api
      .post<ProjectDirectoryPick>("/projects/pick-file", null, {
        params: {
          ...(initialPath ? { initial_path: initialPath } : {}),
          ...(extensions?.length ? { extensions: extensions.join(",") } : {}),
          ...(multiple ? { multiple: true } : {}),
        },
        timeout: 310_000,
      })
      .then((r) => r.data),
  pickSaveFile: (initialPath?: string | null, extension?: string | null) =>
    api
      .post<ProjectDirectoryPick>("/projects/pick-save-file", null, {
        params: {
          ...(initialPath ? { initial_path: initialPath } : {}),
          ...(extension ? { extension } : {}),
        },
        timeout: 310_000,
      })
      .then((r) => r.data),
  pickSaveFileWithFallback: async (initialPath?: string | null, extension?: string | null) => {
    try {
      return await ProjectsApi.pickSaveFile(initialPath, extension);
    } catch (error: any) {
      const status = error?.response?.status;
      if (status !== 404 && status !== 405) throw error;
      const parts = outputPathParts(initialPath, extension);
      const selectedDirectory = await ProjectsApi.pickDirectory(parts.directory || null);
      if (!selectedDirectory.path) return selectedDirectory;
      return {
        path: joinLocalPath(selectedDirectory.path, parts.filename),
        cancelled: false,
        error: null,
      };
    }
  },
  sourceStatus: async (id: number) => {
    return apiGet<ProjectSourceStatus>(
      `/projects/${id}/source-status`,
      undefined,
      SHORT_GET_CACHE_MS,
    );
  },
  prepareSource: (id: number, forceRefresh = false) =>
    api
      .post<ProjectPrepareResult>(`/projects/${id}/prepare-source`, null, {
        params: { force_refresh: forceRefresh },
      })
      .then((r) => r.data),
  orchestrator: (id: number) =>
    apiGet<ProjectOrchestrator>(`/projects/${id}/orchestrator`),
  updateOrchestrator: (id: number, data: Partial<ProjectOrchestrator>) =>
    api.put<ProjectOrchestrator>(`/projects/${id}/orchestrator`, data).then((r) => r.data),
  orchestratorStudio: (id: number, argsOverride?: string) =>
    apiGet<ProjectOrchestratorStudio>(`/projects/${id}/orchestrator/studio`, {
      params: argsOverride?.trim() ? { args_override: argsOverride.trim() } : undefined,
    }),
  orchestratorStepSource: (id: number, stepName: string) =>
    apiGet<ProjectOrchestratorSource>(
      `/projects/${id}/orchestrator/steps/${encodeURIComponent(stepName)}/source`,
    ),
  orchestratorFile: (id: number, fileKey: "config" | "execution" | "setup") =>
    apiGet<ProjectOrchestratorFile>(
      `/projects/${id}/orchestrator/files/${encodeURIComponent(fileKey)}`,
    ),
  orchestratorTree: (id: number, refresh = false) =>
    apiGet<ProjectOrchestratorTree>(`/projects/${id}/orchestrator/tree`, {
      params: refresh ? { refresh: true } : undefined,
    }),
  searchProjectSource: (id: number, data: ProjectSourceSearchRequest, signal?: AbortSignal) =>
    api.post<ProjectSourceSearchResult>(`/projects/${id}/orchestrator/tree/search`, data, { signal }).then((r) => r.data),
  pageProjectSourceMatches: (id: number, data: ProjectSourceSearchRequest & ProjectSourceRevision & { offset: number }) =>
    api.post<ProjectSourceMatch[]>(`/projects/${id}/orchestrator/tree/search-matches`, data).then((r) => r.data),
  replaceProjectSource: (
    id: number,
    data: ProjectSourceSearchRequest & { files: ProjectSourceRevision[]; preserve_local_source: boolean; match_index?: number },
  ) => api.post<ProjectSourceReplaceResult>(`/projects/${id}/orchestrator/tree/replace`, data).then((r) => r.data),
  projectSourceUndo: (id: number) =>
    apiGet<ProjectSourceUndoInfo | null>(`/projects/${id}/orchestrator/tree/replace-undo`, undefined, 0),
  undoProjectSourceReplace: (id: number, token: string) =>
    api.post<ProjectSourceReplaceResult>(`/projects/${id}/orchestrator/tree/replace-undo`, { token }).then((r) => r.data),
  orchestratorTreeFile: (id: number, path: string) =>
    apiGet<ProjectOrchestratorTreeFile>(`/projects/${id}/orchestrator/tree/file`, {
      params: { path },
    }),
  createOrchestratorTreeFile: (
    id: number,
    data: { directory: string; name: string },
  ) =>
    api
      .post<ProjectOrchestratorTreeMutation>(
        `/projects/${id}/orchestrator/tree/file`,
        data,
      )
      .then((r) => r.data),
  renameOrchestratorTreeEntry: (
    id: number,
    data: { path: string; name: string },
  ) =>
    api
      .post<ProjectOrchestratorTreeMutation>(
        `/projects/${id}/orchestrator/tree/entry/rename`,
        data,
      )
      .then((r) => r.data),
  duplicateOrchestratorTreeEntry: (id: number, path: string) =>
    api
      .post<ProjectOrchestratorTreeMutation>(
        `/projects/${id}/orchestrator/tree/entry/duplicate`,
        { path },
      )
      .then((r) => r.data),
  deleteOrchestratorTreeEntry: (id: number, path: string) =>
    api
      .delete<ProjectOrchestratorTreeMutation>(
        `/projects/${id}/orchestrator/tree/entry`,
        { params: { path } },
      )
      .then((r) => r.data),
  revealOrchestratorTreeEntry: (id: number, path: string) =>
    api
      .post(`/projects/${id}/orchestrator/tree/entry/reveal`, { path })
      .then(() => undefined),
  exportOrchestratorProjectZip: (id: number) =>
    api
      .get<Blob>(`/projects/${id}/orchestrator/export`, { responseType: "blob" })
      .then((response) => ({
        blob: response.data,
        filename: attachmentFilename(
          response.headers["content-disposition"],
          `project-${id}.zip`,
        ),
      })),
  validateOrchestratorTreeFile: (id: number, path: string, content: string) =>
    api
      .post<ProjectOrchestratorSourceValidation>(
        `/projects/${id}/orchestrator/tree/file/validate`,
        { content },
        { params: { path } },
      )
      .then((r) => r.data),
  saveOrchestratorTreeFile: (
    id: number,
    path: string,
    data: { content: string; expected_sha256: string },
  ) =>
    api
      .put<ProjectOrchestratorTreeFile>(
        `/projects/${id}/orchestrator/tree/file`,
        data,
        { params: { path } },
      )
      .then((r) => r.data),
  validateOrchestratorFile: (
    id: number,
    fileKey: "config" | "execution" | "setup",
    content: string,
  ) =>
    api
      .post<ProjectOrchestratorSourceValidation>(
        `/projects/${id}/orchestrator/files/${encodeURIComponent(fileKey)}/validate`,
        { content },
      )
      .then((r) => r.data),
  saveOrchestratorFile: (
    id: number,
    fileKey: "config" | "execution" | "setup",
    data: { content: string; expected_sha256: string },
  ) =>
    api
      .put<ProjectOrchestratorFile>(
        `/projects/${id}/orchestrator/files/${encodeURIComponent(fileKey)}`,
        data,
      )
      .then((r) => r.data),
  validateOrchestratorStepSource: (id: number, stepName: string, content: string) =>
    api
      .post<ProjectOrchestratorSourceValidation>(
        `/projects/${id}/orchestrator/steps/${encodeURIComponent(stepName)}/source/validate`,
        { content },
      )
      .then((r) => r.data),
  saveOrchestratorStepSource: (
    id: number,
    stepName: string,
    data: { content: string; expected_sha256: string },
  ) =>
    api
      .put<ProjectOrchestratorSource>(
        `/projects/${id}/orchestrator/steps/${encodeURIComponent(stepName)}/source`,
        data,
      )
      .then((r) => r.data),
  saveOrchestratorSql: (
    id: number,
    fragmentId: string,
    data: { content: string; expected_sha256: string },
  ) =>
    api
      .put<ProjectOrchestratorSqlFragment>(
        `/projects/${id}/orchestrator/sql/${encodeURIComponent(fragmentId)}`,
        data,
      )
      .then((r) => r.data),
  create: (data: Partial<Project>) =>
    api.post<Project>("/projects", data).then((r) => r.data),
  update: (id: number, data: Partial<Project>) =>
    api.patch<Project>(`/projects/${id}`, data).then((r) => r.data),
  remove: (id: number, confirmation = "eliminar") =>
    api.delete(`/projects/${id}`, { params: { confirmation } }).then(() => undefined),
};

// ---------- Workflows ----------
function saveWorkflowRevision<T extends { graph_revision?: number } = WorkflowDetail>(
  id: number,
  path: string,
  payload: object,
  guard?: WorkflowRevisionGuard,
  method: "put" | "patch" = "put",
): Promise<T> {
  const snapshot = JSON.parse(JSON.stringify(payload));
  return queueWorkflowGraphSave(id, async () => {
    guard?.beforeSave();
    try {
      const response = await api[method]<T>(`/workflows/${id}/${path}`, {
        ...snapshot, ...(guard ? { base_revision: guard.getRevision() } : {}),
      });
      guard?.onSaved(response.data);
      return response.data;
    } catch (error) {
      if (isWorkflowEditConflict(error)) guard?.onConflict();
      throw error;
    }
  });
}

function importAzurePatHeaders(pat?: string) {
  return pat ? { "X-Dagflow-Import-Azure-Pat": pat } : {};
}

export const WorkflowsApi = {
  getFresh: (id: number) => {
    clearGetCache();
    return api.get<WorkflowDetail>(`/workflows/${id}`, {
      headers: { "Cache-Control": "no-store", Pragma: "no-cache" },
    }).then((response) => response.data);
  },
  list: () =>
    apiGet<Workflow[]>("/workflows", undefined, LIVE_GET_CACHE_MS),
  listCancellable: (signal?: AbortSignal) =>
    apiGet<Workflow[]>("/workflows", { signal }, LIVE_GET_CACHE_MS),
  indexBootstrap: (signal?: AbortSignal) =>
    apiGet<WorkflowIndexBootstrap>("/ui/workflows/index-bootstrap", { signal }, LIVE_GET_CACHE_MS),
  activeExecutions: (signal?: AbortSignal) =>
    apiGet<WorkflowActiveExecution[]>("/workflows/executions/active", { signal }, 0),
  get: (id: number, signal?: AbortSignal) =>
    apiGet<WorkflowDetail>(`/workflows/${id}`, { signal }, LIVE_GET_CACHE_MS),
  editorBootstrap: (id: number, signal?: AbortSignal) =>
    api
      .get<WorkflowEditorBootstrap>(`/ui/workflows/${id}/bootstrap`, { signal })
      .then((response) => {
        writeWorkflowEditorBootstrapSnapshot(response.data);
        return response.data;
      }),
  nodeRuntime: (id: number, signal?: AbortSignal) =>
    apiGet<NodeExecution[]>(`/ui/workflows/${id}/node-runtime`, { signal }, 0),
  recoveryPolicy: (id: number) =>
    apiGet<WorkflowRecoveryPolicy>(`/workflows/${id}/recovery-policy`, undefined, LIVE_GET_CACHE_MS),
  updateRecoveryPolicy: (id: number, data: WorkflowRecoveryPolicy) =>
    api.put<WorkflowRecoveryPolicy>(`/workflows/${id}/recovery-policy`, data).then((r) => r.data),
  preflight: (id: number, signal?: AbortSignal) =>
    apiGet<WorkflowPreflight>(`/workflows/${id}/preflight`, { signal }, 0),
  create: (data: Partial<Workflow>) =>
    api.post<Workflow>("/workflows", data).then((r) => r.data),
  createWithGraph: (graph: { nodes: NodeIn[]; edges: EdgeIn[]; canvas_notes?: CanvasNoteIn[] }) =>
    api.post<WorkflowDetail>("/workflows/with-graph", { graph }).then((r) => r.data),
  update: (id: number, data: Partial<Workflow>) =>
    api.patch<Workflow>(`/workflows/${id}`, data).then((r) => r.data),
  remove: (id: number) =>
    api.delete(`/workflows/${id}`).then(() => undefined),
  bulkRemove: (ids: number[]) =>
    api
      .delete<{ deleted_ids: number[]; skipped_ids: number[]; deleted_count: number }>("/workflows/bulk", {
        data: { ids },
      })
      .then((r) => r.data),
  saveGraph: (id: number, payload: { nodes: NodeIn[]; edges: EdgeIn[]; canvas_notes?: CanvasNoteIn[]; base_revision?: number }, guard?: WorkflowRevisionGuard) =>
    saveWorkflowRevision(id, "graph", payload, guard),
  saveCanvasNotes: (id: number, payload: { canvas_notes: CanvasNoteIn[]; comment?: string | null; base_revision?: number }, guard?: WorkflowRevisionGuard) =>
    saveWorkflowRevision(id, "canvas-notes", payload, guard),
  run: async (
    id: number,
    options?: {
      override_args?: string | null;
      start_node_key?: string | null;
      node_keys?: string[] | null;
      super_node_key?: string;
      internal_target_node_key?: string;
      run_id?: string | null;
      logical_date?: string | null;
      run_config?: Record<string, unknown> | null;
    },
  ) => {
    return api
      .post<Execution>(`/workflows/${id}/run`, options ?? {})
      .then((r) => r.data);
  },
  runIterations: (
    id: number,
    payload: {
      items: Array<{
        parameters: Record<string, unknown>;
        run_id?: string | null;
        logical_date?: string | null;
        run_config?: Record<string, unknown> | null;
      }>;
      override_args?: string | null;
      start_node_key?: string | null;
      node_keys?: string[] | null;
      run_config?: Record<string, unknown> | null;
    },
  ) =>
    api
      .post<Execution[]>(`/workflows/${id}/run-iterations`, payload)
      .then((r) => r.data),
  resetNodeRuntime: (
    id: number,
    nodeKey: string,
    options?: { include_downstream?: boolean; delete_cache?: boolean; super_node_key?: string },
  ) =>
    api
      .delete<{
        workflow_id: number;
        node_key: string;
        include_downstream: boolean;
        nodes_reset: string[];
        nodes_deferred_active: string[];
        reset_execution_floor?: number;
        xcoms_deleted: number;
        node_executions_deleted: number;
        cache_files_deleted: number;
        cache_bytes_deleted: number;
      }>(`/workflows/${id}/nodes/${encodeURIComponent(nodeKey)}/runtime`, {
        params: {
          include_downstream: options?.include_downstream ?? true,
          delete_cache: options?.delete_cache ?? true,
          super_node_key: options?.super_node_key,
        },
      })
      .then((r) => r.data),
  resetNodesRuntime: (
    id: number,
    payload: { node_keys: string[]; include_downstream?: boolean; delete_cache?: boolean; super_node_key?: string },
  ) =>
    api
      .post<{
        workflow_id: number;
        node_keys: string[];
        include_downstream: boolean;
        nodes_reset: string[];
        nodes_deferred_active: string[];
        reset_execution_floor?: number;
        xcoms_deleted: number;
        node_executions_deleted: number;
        cache_files_deleted: number;
        cache_bytes_deleted: number;
      }>(`/workflows/${id}/nodes/runtime/reset`, payload)
      .then((r) => r.data),
  exportJson: (id: number) => apiGet<unknown>(`/workflows/${id}/export`, undefined, 0),
  exportProjectZip: (id: number, projectExclusions?: WorkflowExportExclusions, includeVersions = false) => {
    const url = `/workflows/${id}/project/export`;
    const config = { responseType: "blob" as const, timeout: 310_000, params: { include_versions: includeVersions } };
    return (projectExclusions
      ? api.post<Blob>(url, { project_exclusions: projectExclusions }, config)
      : api.get<Blob>(url, config)).then((r) => r.data).catch(async (error: unknown) => {
        throw await normalizeDownloadError(error);
      });
  },
  exportFiles: (id: number, includeVersions: boolean, options?: { projectId?: number; directory?: string; includeEntries?: boolean }) =>
    apiGet<WorkflowExportFiles>(`/workflows/${id}/export/files`, {
      params: {
        include_versions: includeVersions,
        project_id: options?.projectId,
        directory: options?.directory,
        include_entries: options?.includeEntries,
      },
    }, 0),
  exportMeshJson: (id: number, scheduleId?: number) =>
    apiGet<unknown>(
      `/workflows/${id}/export`,
      {
        params: {
          mesh_handoff: true,
          include_versions: false,
          ...(scheduleId ? { schedule_id: scheduleId } : {}),
        },
      },
      0,
    ),
  importJson: (payload: unknown, pat?: string) =>
    api.post<WorkflowDetail>("/workflows/import", payload, {
      headers: importAzurePatHeaders(pat), timeout: 310_000,
    }).then((r) => r.data),
  inspectJson: (payload: unknown) =>
    api.post<DagflowProjectImportPreview>("/workflows/import/inspect", payload).then((r) => r.data),
  inspectProjectZip: (file: File, resource_mappings?: DagflowProjectResourceMappings) => {
    const body = new FormData();
    body.append("file", file);
    body.append("resource_mappings", JSON.stringify(resource_mappings ?? {}));
    return api
      .post<DagflowProjectImportPreview>("/workflows/project/inspect", body, {
        headers: { "Content-Type": "multipart/form-data" },
        timeout: 310_000,
      })
      .then((r) => r.data);
  },
  importProjectZip: (file: File, resource_mappings?: DagflowProjectResourceMappings, pat?: string) => {
    const body = new FormData();
    body.append("file", file);
    body.append("resource_mappings", JSON.stringify(resource_mappings ?? {}));
    return api
      .post<WorkflowDetail>("/workflows/project/import", body, {
        headers: { "Content-Type": "multipart/form-data", ...importAzurePatHeaders(pat) },
        timeout: 310_000,
      })
      .then((r) => r.data);
  },
  inspectProjectFolder: (files: File[], resource_mappings?: DagflowProjectResourceMappings) => {
    const body = new FormData();
    files.forEach((file) => {
      const relativePath = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
      body.append("files", file, relativePath);
    });
    body.append("resource_mappings", JSON.stringify(resource_mappings ?? {}));
    return api
      .post<DagflowProjectImportPreview>("/workflows/project/inspect-folder", body, {
        headers: { "Content-Type": "multipart/form-data" },
        timeout: 310_000,
      })
      .then((r) => r.data);
  },
  importProjectFolder: (files: File[], resource_mappings?: DagflowProjectResourceMappings, pat?: string) => {
    const body = new FormData();
    files.forEach((file) => {
      const relativePath = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
      body.append("files", file, relativePath);
    });
    body.append("resource_mappings", JSON.stringify(resource_mappings ?? {}));
    return api
      .post<WorkflowDetail>("/workflows/project/import-folder", body, {
        headers: { "Content-Type": "multipart/form-data", ...importAzurePatHeaders(pat) },
        timeout: 310_000,
      })
      .then((r) => r.data);
  },
  inspectProjectAzure: (payload: {
    repo_url: string;
    branch?: string;
    project_path?: string;
    resource_mappings?: DagflowProjectResourceMappings;
    azure_pat?: string;
  }) =>
    api
      .post<DagflowProjectImportPreview>("/workflows/project/azure/inspect", payload, { timeout: 310_000 })
      .then((r) => r.data),
  importProjectAzure: (payload: {
    repo_url: string;
    branch?: string;
    project_path?: string;
    resource_mappings?: DagflowProjectResourceMappings;
    azure_pat?: string;
  }, pat?: string) =>
    api
      .post<WorkflowDetail>("/workflows/project/azure/import", payload, { headers: importAzurePatHeaders(pat), timeout: 310_000 })
      .then((r) => r.data),
  syncProjectAzure: (
    id: number,
    payload: {
      repo_url: string;
      branch?: string;
      project_path?: string;
      commit_message?: string;
      dry_run?: boolean;
      push?: boolean;
      azure_pat?: string;
    },
  ) =>
    api
      .post<DagflowProjectAzureSyncResult>(`/workflows/${id}/project/azure/sync`, payload, { timeout: 310_000 })
      .then((r) => r.data),
  publishProjectAzure: (
    id: number,
    payload: {
      repo_url: string;
      branch?: string;
      project_path?: string;
      commit_message?: string;
      create_branch?: boolean;
      azure_pat?: string;
    },
  ) =>
    api
      .post<{
        ok: boolean;
        repo_url: string;
        branch: string;
        project_path: string;
        commit?: string | null;
        files_written: number;
        message: string;
      }>(`/workflows/${id}/project/azure/publish`, payload, { timeout: 310_000 })
      .then((r) => r.data),
  versions: (id: number) =>
    apiGet<WorkflowVersion[]>(`/workflows/${id}/versions`, undefined, SHORT_GET_CACHE_MS),
  version: (id: number, versionNumber: number) =>
    apiGet<WorkflowVersionSnapshot>(
      `/workflows/${id}/versions/${versionNumber}`,
      undefined,
      SHORT_GET_CACHE_MS,
    ),
  restoreVersion: (id: number, versionNumber: number, comment?: string | null) =>
    api
      .post<WorkflowDetail>(`/workflows/${id}/versions/${versionNumber}/restore`, { comment })
      .then((r) => r.data),
  sensorSummary: (id: number, signal?: AbortSignal) =>
    apiGet<WorkflowSensorSummary>(`/workflows/${id}/sensors`, { signal }, LIVE_GET_CACHE_MS),
  sensorOutputs: (id: number, signal?: AbortSignal) =>
    apiGet<WorkflowSensorOutput[]>(`/workflows/${id}/sensor-outputs`, { signal }, LIVE_GET_CACHE_MS),
  testSensorCondition: (payload: {
    workflow_id?: number;
    connection_id: number;
    condition_table: string;
    condition_column: string;
    condition_value: string;
    condition_date_column: string;
    condition_date: string;
    query_timeout_seconds: number;
  }) =>
    api
      .post<{ matched: boolean; evaluated_date: string | null }>(
        "/workflows/sensors/test-condition",
        payload,
        { timeout: Math.max(API_TIMEOUT_MS, (payload.query_timeout_seconds + 15) * 1000) },
      )
      .then((r) => r.data),
  sensorSummaries: (signal?: AbortSignal) =>
    apiGet<WorkflowSensorSummary[]>(
      "/workflows/sensors/summary",
      { signal },
      LIVE_GET_CACHE_MS,
    ),
  updateSensor: (id: number, nodeKey: string, enabled: boolean, guard?: WorkflowRevisionGuard) =>
    saveWorkflowRevision<WorkflowSensor>(id, `sensors/${encodeURIComponent(nodeKey)}`, { enabled }, guard, "patch"),
  updateSensors: (id: number, enabled: boolean, guard?: WorkflowRevisionGuard) =>
    saveWorkflowRevision<WorkflowSensorSummary>(id, "sensors", { enabled }, guard, "patch"),
};

export const WorkflowPermissionsApi = {
  list: (workflowId: number) =>
    apiGet<WorkflowPermission[]>(
      `/workflows/${workflowId}/permissions`,
      undefined,
      SHORT_GET_CACHE_MS,
    ),
  create: (
    workflowId: number,
    data: { username: string; permission: "view" | "edit" },
  ) =>
    api
      .post<WorkflowPermission>(`/workflows/${workflowId}/permissions`, data)
      .then((r) => r.data),
  update: (
    workflowId: number,
    permissionId: number,
    data: { permission: "view" | "edit" },
  ) =>
    api
      .patch<WorkflowPermission>(
        `/workflows/${workflowId}/permissions/${permissionId}`,
        data,
      )
      .then((r) => r.data),
  remove: (workflowId: number, permissionId: number) =>
    api
      .delete(`/workflows/${workflowId}/permissions/${permissionId}`)
      .then(() => undefined),
};

export const WorkflowPresenceApi = {
  heartbeat: (workflowId: number, data: { session_id: string; mode: "viewing" | "editing" }) =>
    api
      .post<PresenceState>(`/workflows/${workflowId}/presence/heartbeat`, data)
      .then((r) => r.data),
  list: (workflowId: number) =>
    apiGet<PresenceState>(`/workflows/${workflowId}/presence`, undefined, LIVE_GET_CACHE_MS),
  leave: (workflowId: number, sessionId: string) =>
    api
      .delete(`/workflows/${workflowId}/presence/${encodeURIComponent(sessionId)}`)
      .then(() => undefined),
  broadcastGraph: (
    workflowId: number,
    data: { session_id: string; nodes: NodeIn[]; edges: EdgeIn[]; canvas_notes?: CanvasNoteIn[] },
  ) =>
    api
      .post<{ ok: boolean }>(`/workflows/${workflowId}/presence/graph`, data)
      .then((r) => r.data),
};

export const WorkflowTemplatesApi = {
  list: () =>
    apiGet<WorkflowTemplate[]>("/workflow-templates"),
  create: (templateId: string, data: { name?: string | null; is_active?: boolean }) =>
    api
      .post<WorkflowDetail>(`/workflow-templates/${templateId}/create`, data)
      .then((r) => r.data),
};

// ---------- Workflow Triggers ----------
export const WorkflowTriggersApi = {
  list: (workflowId?: number) =>
    apiGet<WorkflowTrigger[]>(
      "/workflow-triggers",
      { params: workflowId ? { workflow_id: workflowId } : undefined },
      SHORT_GET_CACHE_MS,
    ),
  create: (data: Partial<WorkflowTrigger>) =>
    api.post<WorkflowTrigger>("/workflow-triggers", data).then((r) => r.data),
  remove: (id: number) =>
    api.delete(`/workflow-triggers/${id}`).then(() => undefined),
};

// ---------- Global Variables ----------
export const VariablesApi = {
  list: () => apiGet<GlobalVariable[]>("/variables"),
  create: (data: {
    key: string;
    value: string;
    description?: string | null;
    is_active?: boolean;
  }) => api.post<GlobalVariable>("/variables", data).then((r) => r.data),
  update: (
    id: number,
    data: Partial<{
      key: string;
      value: string;
      description: string | null;
      is_active: boolean;
    }>,
  ) => api.patch<GlobalVariable>(`/variables/${id}`, data).then((r) => r.data),
  remove: (id: number) => api.delete(`/variables/${id}`).then(() => undefined),
};

// ---------- Settings ----------
export const DEVELOPMENT_CONSOLE_KEY = ["development-nodes"] as const;

export const DevelopmentNodesApi = {
  console: () => apiGet<DevelopmentConsole>("/development-nodes", undefined, 0),
  enter: (password: string, setup: boolean) => api.post("/development-nodes/session", { password, setup }),
  leave: () => api.delete("/development-nodes/session"),
  toggle: (type: string, revision: number, enabled: boolean) =>
    api.put(`/development-nodes/access/${type}`, { revision, enabled }).then((response) => response.data),
  createWorkflow: (name: string) =>
    api.post<Workflow>("/development-nodes/workflows", { name }).then((response) => response.data),
  definitions: () => apiGet<SemanticPlan[]>("/development-nodes/semantic/definitions", undefined, 0),
  addDefinition: (definition: unknown) =>
    api.post<SemanticPlan>("/development-nodes/semantic/definitions", definition).then((response) => response.data),
  resolve: (concept: string, version?: number) =>
    apiGet<SemanticPlan>("/development-nodes/semantic/resolve", { params: { concept, version } }, 0),
};

export const SettingsApi = {
  me: () => apiGet<DagflowSettingsResponse>("/settings/me", undefined, SHORT_GET_CACHE_MS),
  update: (settings: Partial<DagflowSettings>) =>
    api.patch<DagflowSettingsResponse>("/settings/me", { settings }).then((r) => r.data),
  reset: () => api.post<DagflowSettingsResponse>("/settings/me/reset").then((r) => r.data),
};

// ---------- Execution Pools ----------
export const ExecutionPoolsApi = {
  list: () => apiGet<ExecutionPool[]>("/execution-pools", undefined, SHORT_GET_CACHE_MS),
  create: (data: {
    name: string;
    description?: string | null;
    slots: number;
    is_active?: boolean;
  }) => api.post<ExecutionPool>("/execution-pools", data).then((r) => r.data),
  update: (
    id: number,
    data: Partial<{
      name: string;
      description: string | null;
      slots: number;
      is_active: boolean;
    }>,
  ) => api.patch<ExecutionPool>(`/execution-pools/${id}`, data).then((r) => r.data),
  remove: (id: number) => api.delete(`/execution-pools/${id}`).then(() => undefined),
};

export const ExecutionQueuesApi = {
  list: () => apiGet<ExecutionQueue[]>("/execution-queues", undefined, SHORT_GET_CACHE_MS),
  create: (data: {
    name: string;
    description?: string | null;
    workers: number;
    is_active?: boolean;
  }) => api.post<ExecutionQueue>("/execution-queues", data).then((r) => r.data),
  update: (
    id: number,
    data: Partial<{
      name: string;
      description: string | null;
      workers: number;
      is_active: boolean;
    }>,
  ) => api.patch<ExecutionQueue>(`/execution-queues/${id}`, data).then((r) => r.data),
  remove: (id: number) => api.delete(`/execution-queues/${id}`).then(() => undefined),
};

// ---------- Schedules ----------
export const SchedulesApi = {
  list: (workflowId?: number, signal?: AbortSignal) =>
    apiGet<Schedule[]>(
      "/schedules",
      {
        params: workflowId ? { workflow_id: workflowId } : undefined,
        signal,
      },
      SHORT_GET_CACHE_MS,
    ),
  get: (id: number) =>
    apiGet<Schedule>(`/schedules/${id}`, undefined, SHORT_GET_CACHE_MS),
  create: (data: Partial<Schedule>) =>
    api.post<Schedule>("/schedules", data).then((r) => r.data),
  update: (id: number, data: Partial<Schedule>) =>
    api.patch<Schedule>(`/schedules/${id}`, data).then((r) => r.data),
  remove: (id: number) =>
    api.delete(`/schedules/${id}`).then(() => undefined),
  runNow: (id: number) =>
    api.post<Execution>(`/schedules/${id}/run-now`).then((r) => r.data),
  backfill: (id: number, data: ScheduleBackfillRequest) =>
    api
      .post<ScheduleBackfillResponse>(`/schedules/${id}/backfill`, data)
      .then((r) => r.data),
  activity: (id: number, day: string, signal?: AbortSignal) =>
    apiGet<ScheduleActivity>(`/schedules/${id}/activity`, { params: { day }, signal }, 0),
  retryOccurrence: (id: number, logicalDate: string, expectedLatestExecutionId: number | null) =>
    api.post<Execution>(`/schedules/${id}/occurrence-runs`, {
      logical_date: logicalDate, expected_latest_execution_id: expectedLatestExecutionId,
    }).then((response) => response.data),
  calendar: (params: { start: string; end: string }) =>
    apiGet<ScheduleCalendarEvent[]>("/schedules/calendar", { params }, SHORT_GET_CACHE_MS),
};

// ---------- Executions ----------
async function getAllExecutionLogs(
  id: number,
  nodeKey?: string,
  signal?: AbortSignal,
): Promise<ExecutionLog[]> {
  const pageSize = 5_000;
  const rows: ExecutionLog[] = [];
  let afterId = 0;
  while (true) {
    const page = await apiGet<ExecutionLog[]>(
      `/executions/${id}/logs`,
      { params: { after_id: afterId, limit: pageSize, ...(nodeKey ? { node_key: nodeKey } : {}) }, signal },
      0,
    );
    if (page.length === 0) break;
    rows.push(...page);
    const nextAfterId = Math.max(...page.map((row) => Number(row.id) || 0));
    if (page.length < pageSize || nextAfterId <= afterId) break;
    afterId = nextAfterId;
  }
  return rows;
}

export const ExecutionsApi = {
  history: (params: {
    workflow_id?: number;
    q?: string;
    kind?: ExecutionKind;
    status?: ExecutionStatus;
    started_from?: string;
    started_to?: string;
    page?: number;
  }, signal?: AbortSignal) => apiGet<ExecutionHistory>("/executions/history", { params: { ...params, compact: true }, signal }, 0),
  list: (workflowId?: number, limit = 100, signal?: AbortSignal) =>
    apiGet<Execution[]>(
      "/executions",
      {
        params: { workflow_id: workflowId, limit },
        signal,
      },
      LIVE_GET_CACHE_MS,
    ),
  canvasHistory: (workflowId: number, limit: number, beforeId: number | null, signal?: AbortSignal) =>
    apiGet<Pick<Execution, "id" | "created_at" | "started_at">[]>("/executions/canvas-history", {
      params: { workflow_id: workflowId, before_id: beforeId, limit }, signal,
    }, 0),
  get: (id: number, signal?: AbortSignal) =>
    apiGet<ExecutionDetail>(`/executions/${id}`, { signal }, LIVE_GET_CACHE_MS),
  canvas: (id: number, signal?: AbortSignal) =>
    apiGet<ExecutionCanvas>(`/executions/${id}/canvas`, { signal }, 0),
  recentForNode: (workflowId: number, nodeKey: string) =>
    apiGet<ExecutionDetail>(
      "/executions/recent-node",
      { params: { workflow_id: workflowId, node_key: nodeKey } },
      0,
    ),
  logs: (id: number, after_id = 0, limit = 1000, nodeKey?: string, signal?: AbortSignal) =>
    apiGet<ExecutionLog[]>(
      `/executions/${id}/logs`,
      { params: { after_id, limit, ...(nodeKey ? { node_key: nodeKey } : {}) }, signal },
      0,
    ),
  allLogs: (id: number, nodeKey?: string, signal?: AbortSignal) =>
    getAllExecutionLogs(id, nodeKey, signal),
  logPage: (id: number, params: { before_id?: number; search?: string; node_key?: string; errors_only?: boolean; exclude_runtime_events?: boolean; limit?: number }, signal?: AbortSignal) =>
    apiGet<{ logs: ExecutionLog[]; has_more: boolean; before_id: number | null }>(
      `/executions/${id}/logs/page`, { params, signal }, 0),
  diagnostics: (id: number) => apiGet<{
    failures: { node_key: string; node_name: string; category: string; message: string; action: string }[];
    unexecuted_downstream: { node_key: string; node_name: string; status: string; upstream_failures: string[] }[];
    graph_source: string; execution_message: string; previous_success?: PreviousSuccessfulExecution | null;
  }>(`/executions/${id}/diagnostics`, {}, 0),
  xcoms: (id: number, nodeKey?: string, options?: { limit?: number; signal?: AbortSignal }) =>
    apiGet<NodeXCom[]>(
      `/executions/${id}/xcoms`,
      { params: { node_key: nodeKey, limit: options?.limit }, signal: options?.signal },
      LIVE_GET_CACHE_MS,
    ),
  cancel: (id: number) =>
    api.post<Execution>(`/executions/${id}/cancel`).then((r) => r.data),
  remove: (id: number) =>
    api.delete(`/executions/${id}`).then(() => undefined),
  removeMany: (ids: number[]) =>
    api.post<ExecutionBulkDeleteResult>("/executions/bulk-delete", { ids }).then((r) => r.data),
  retry: (id: number) =>
    api.post<Execution>(`/executions/${id}/retry`).then((r) => r.data),
  replay: (id: number) =>
    api.post<Execution>(`/executions/${id}/replay`).then((r) => r.data),
  recoveryPlan: (id: number, mode: "exact_retry" | "current_retry" = "exact_retry") =>
    apiGet<ExactRecoveryPlan>(`/executions/${id}/recovery-plan`, { params: { mode } }, 0),
  pythonOperations: (id: number, nodeKey: string, offset = 0, limit = 100) =>
    apiGet<PythonOperationMap>(
      `/executions/${id}/python-operations`,
      { params: { node_key: nodeKey, offset, limit } },
      0,
    ),
  recover: (id: number, data: {
    plan_token: string;
    mode: "exact_retry" | "current_retry";
    confirm_unknown_nodes: boolean;
    confirm_current_changes: boolean;
  }) =>
    api.post<RecoveryCreateResponse>(`/executions/${id}/recover`, data).then((r) => r.data),
  recoveryChain: (id: number) =>
    apiGet<ExecutionRecovery[]>(`/executions/${id}/recovery-chain`, undefined, 0),
  cancelRecovery: (executionId: number, recoveryId: number) =>
    api
      .post<ExecutionRecovery>(`/executions/${executionId}/recoveries/${recoveryId}/cancel`)
      .then((r) => r.data),
  decideApproval: (
    executionId: number,
    approvalId: number,
    decision: "approve" | "reject",
    comment?: string,
  ) =>
    api
      .post<import("./types").ApprovalRequest>(
        `/executions/${executionId}/approvals/${approvalId}/decision`,
        { decision, comment: comment?.trim() || null },
      )
      .then((r) => r.data),
};

// ---------- ETL ----------
export const EtlApi = {
  previewTransform: (data: {
    workflow_id: number;
    node_key: string;
    execution_id: number | null;
    revision: string;
    recipe: DatasetTransformRecipe;
  }, signal?: AbortSignal) =>
    api.post<DatasetTransformResult>("/etl/transform-preview", data, { signal }).then((response) => response.data),
  preview: (data: {
    workflow_id: number;
    node_key: string;
    node_type: NodeType;
    config: Record<string, unknown>;
    limit?: number;
    offset?: number;
    filters?: Record<string, string>;
    global_filter?: string;
    sort?: { column: string; direction: "asc" | "desc" } | null;
    include_profile?: boolean;
    include_filtered_count?: boolean;
    column_offset?: number;
    column_limit?: number;
    prefer_config?: boolean;
    path_key?: "output_path" | "report_path";
  }, options?: { signal?: AbortSignal }) =>
    api
      .post<EtlPreview>("/etl/preview", data, { signal: options?.signal })
      .then((r) => r.data)
      .catch((error) => {
        if (error?.response?.status !== 405) throw error;
        return api
          .get<EtlPreview>("/etl/preview", {
            params: {
              workflow_id: data.workflow_id,
              node_key: data.node_key,
              node_type: data.node_type,
              config_json: JSON.stringify(data.config ?? {}),
              limit: data.limit ?? 100,
              offset: data.offset ?? 0,
              filters_json: JSON.stringify(data.filters ?? {}),
              global_filter: data.global_filter ?? "",
              sort_json: JSON.stringify(data.sort ?? null),
              include_profile: data.include_profile ?? false,
              include_filtered_count: data.include_filtered_count ?? true,
              column_offset: data.column_offset ?? 0,
              column_limit: data.column_limit ?? 0,
              prefer_config: data.prefer_config ?? false,
              path_key: data.path_key,
            },
            signal: options?.signal,
          })
          .then((r) => r.data);
      }),
  diagnoseModelScoring: (data: {
    workflow_id: number;
    node_key?: string;
    config: Record<string, unknown>;
    input_schema?: Record<string, unknown>;
    metadata_only?: boolean;
  }) => api.post<ModelScoringDiagnostic>("/etl/model-scoring/diagnose", data).then((r) => r.data),
  schema: (data: {
    workflow_id: number;
    node_key: string;
    node_type: NodeType;
    config: Record<string, unknown>;
    prefer_config?: boolean;
    max_file_bytes?: number;
  }) =>
    api
      .post<EtlSchema>("/etl/schema", data)
      .then((r) => r.data)
      .catch((error) => {
        // 404 is a valid domain response (the configured source does not
        // exist); retrying it through the legacy GET endpoint doubles the
        // latency and the filesystem work. Only fall back for old servers
        // which explicitly reject POST.
        if (error?.response?.status !== 405) throw error;
        return api
          .get<EtlSchema>("/etl/schema", {
            params: {
              workflow_id: data.workflow_id,
              node_key: data.node_key,
              node_type: data.node_type,
              config_json: JSON.stringify(data.config ?? {}),
              prefer_config: data.prefer_config ?? true,
            },
          })
          .then((r) => r.data);
      }),
  state: (workflowId: number) =>
    apiGet<EtlRuntimeState>("/etl/state", { params: { workflow_id: workflowId } }, LIVE_GET_CACHE_MS),
  cacheInventory: (workflowId: number) =>
    apiGet<EtlCacheInventory>("/etl/cache/inventory", { params: { workflow_id: workflowId } }, LIVE_GET_CACHE_MS),
  cacheOverview: () =>
    apiGet<EtlCacheOverview>("/etl/cache/inventory/all", { params: { overview: true } }, LIVE_GET_CACHE_MS),
  revealCachePath: (path: string) =>
    api
      .post<{ path: string; directory: string; opened: boolean }>("/etl/cache/reveal", { path })
      .then((r) => r.data),
  previewCacheHtml: (path: string) =>
    api
      .post<string>("/etl/cache/html", { path }, { responseType: "text" })
      .then((r) => r.data),
  deleteCacheFiles: (
    workflowId: number,
    paths: string[],
    options?: { delete_xcom_rows?: boolean; dry_run?: boolean; node_key?: string },
  ) =>
    api
      .delete<EtlCacheFileDeleteResult>("/etl/cache/files", {
        data: {
          workflow_id: workflowId,
          paths,
          node_key: options?.node_key,
          delete_xcom_rows: options?.delete_xcom_rows ?? true,
          dry_run: options?.dry_run ?? false,
        },
      })
      .then((r) => r.data),
  compactLegacyCache: (workflowId?: number | null, options?: { dry_run?: boolean }) =>
    api
      .post<EtlCacheCompactLegacyResult>("/etl/cache/compact-legacy", {
        workflow_id: workflowId ?? null,
        dry_run: options?.dry_run ?? false,
      })
      .then((r) => r.data),
  downloadReport: (workflowId: number, format: "json" | "csv") =>
    api
      .get<Blob>("/etl/report", {
        params: { workflow_id: workflowId, format, download: true },
        responseType: "blob",
      })
      .then((r) => r.data),
  cleanupCache: (
    workflowId: number,
    options?: { keep_latest?: boolean; dry_run?: boolean; max_age_hours?: number },
  ) =>
    api
      .delete<{
        workflow_id: number;
        dry_run: boolean;
        keep_latest: boolean;
        max_age_hours: number;
        inspected_files: number;
        deleted_files: number;
        deleted_bytes: number;
        kept_files: number;
      }>("/etl/cache", {
        params: {
          workflow_id: workflowId,
          keep_latest: options?.keep_latest ?? true,
          dry_run: options?.dry_run ?? false,
          max_age_hours: options?.max_age_hours ?? 0,
        },
      })
      .then((r) => r.data),
};

// ---------- Dashboard ----------
export const DashboardApi = {
  bootstrap: () =>
    apiGet<DashboardBootstrap>("/dashboard/bootstrap", undefined, SHORT_GET_CACHE_MS),
  summary: () =>
    apiGet<DashboardSummary>("/dashboard/summary", undefined, SHORT_GET_CACHE_MS),
};

export const UiBootstrapApi = {
  bootstrap: () =>
    apiGet<UiBootstrap>("/ui/bootstrap", undefined, tunneledAccess ? 5 * 60_000 : SHORT_GET_CACHE_MS),
};

// ---------- System Operations ----------
export const SystemApi = {
  info: () => apiGet<SystemInfo>("/system/info", undefined, SHORT_GET_CACHE_MS),
  diagnostics: (options?: { fresh?: boolean; signal?: AbortSignal }) =>
    apiGet<SystemDiagnostics>("/system/diagnostics", { signal: options?.signal }, options?.fresh ? 0 : SHORT_GET_CACHE_MS),
  downloadSupportBundle: () =>
    api.get<Blob>("/system/support-bundle", { responseType: "blob", timeout: 60_000 }).then((r) => r.data),
  enterpriseReadiness: () =>
    apiGet<EnterpriseReadiness>("/system/enterprise-readiness", undefined, SHORT_GET_CACHE_MS),
  exportBackup: () => apiGet<unknown>("/system/backup", undefined, 0),
  inspectBackup: (payload: unknown) =>
    api.post<BackupInspection>("/system/backup/inspect", payload).then((r) => r.data),
  publishBackupAzure: (payload: BackupAzurePayload) =>
    api.post<BackupAzurePublishResult>("/system/backup/azure/publish", payload, { timeout: 310_000 }).then((r) => r.data),
  inspectBackupAzure: (payload: BackupAzurePayload) =>
    api.post<BackupInspection>("/system/backup/azure/inspect", payload, { timeout: 310_000 }).then((r) => r.data),
  importBackupAzure: (payload: BackupAzurePayload) =>
    api.post<BackupImportResult>("/system/backup/azure/import", payload, { timeout: 310_000 }).then((r) => r.data),
  backupStatus: () => apiGet<BackupStatus>("/system/backup/status", undefined, SHORT_GET_CACHE_MS),
  createBackupSnapshot: () => api.post<BackupStatus["latest"]>("/system/backup/snapshot").then((r) => r.data),
  importBackup: (payload: unknown) =>
    api
      .post<BackupImportResult>("/system/backup/import", payload)
      .then((r) => r.data),
};

export const PlatformApi = {
  agents: () =>
    apiGet<ExecutionAgentPlatformPayload>("/platform/agents", undefined, LIVE_GET_CACHE_MS),
  updateAgent: (agentId: string, payload: { desired_state?: "active" | "draining"; shared_with_team?: boolean }) =>
    api.patch(`/platform/agents/${encodeURIComponent(agentId)}`, payload).then((r) => r.data),
  executionDatasets: (executionId: number) =>
    apiGet<ExecutionDatasetsPayload>(`/platform/executions/${executionId}/datasets`, undefined, LIVE_GET_CACHE_MS),
  executionCapsule: (executionId: number) =>
    apiGet<ExecutionCapsulePayload>(`/platform/executions/${executionId}/capsule`, undefined, LIVE_GET_CACHE_MS),
  executionTelemetry: (executionId: number) =>
    apiGet<ExecutionTelemetryPayload>(`/platform/executions/${executionId}/telemetry`, undefined, LIVE_GET_CACHE_MS),
};
