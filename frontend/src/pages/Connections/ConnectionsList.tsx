import { ResourceImpactPreview } from "../../components/ResourceImpactPreview";
import { DraftModal } from "../../components/DraftModal";
import { useFormDraft } from "../../hooks/useFormDraft";
import { ListLoadError } from "../../components/ListLoadError";
import { ResourceConfigurationReview } from "../../components/ResourceConfigurationReview";
import { isListedConnection } from "../../lib/workspaceNavigation";
import { useListDetail } from "../../hooks/useListDetail";
import { useListPreference, useListScroll, useListSelection } from "../../hooks/useListContext";
import { useRememberOpened } from "../../hooks/useWorkspacePreferences";
import { T, useTr } from "../../lib/i18n";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  Clock3,
  Database,
  Mail,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
  Wifi,
  XCircle,
} from "lucide-react";

import { IntegrationConnectionsApi, SecretsApi } from "../../lib/api";
import { EmptyState } from "../../components/EmptyState";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { Modal } from "../../components/Modal";
import { PageLoading } from "../../components/PageLoading";
import { PageHeader } from "../../components/PageHeader";
import { useToast } from "../../components/Toast";
import { ViewModeToggle, type ViewMode } from "../../components/ViewModeToggle";
import { formatDate } from "../../lib/format";
import { isTunneledAccess } from "../../lib/networkProfile";
import type { IntegrationConnection, IntegrationProvider } from "../../lib/types";

interface FormState {
  name: string;
  provider: IntegrationProvider;
  dsn: string;
  tenant_id: string;
  client_id: string;
  default_mailbox: string;
  client_secret_secret_id: string;
  is_active: boolean;
}

const IMPACT_FIELDS: (keyof FormState)[] = [
  "dsn", "tenant_id", "client_id", "default_mailbox", "client_secret_secret_id", "is_active",
];

function formFromConnection(conn: IntegrationConnection | null): FormState {
  const config = conn?.config ?? {};
  const dsn = String((config.dsn as string | null) ?? "");
  return {
    name: conn?.provider === "impala_odbc" ? dsn || conn?.name || "" : conn?.name || "",
    provider: conn?.provider ?? "impala_odbc",
    dsn,
    tenant_id: conn?.tenant_id ?? "",
    client_id: conn?.client_id ?? "",
    default_mailbox: conn?.default_mailbox ?? "",
    client_secret_secret_id: String(conn?.config?.client_secret_secret_id ?? ""),
    is_active: conn?.is_active ?? true,
  };
}

function providerLabel(provider: IntegrationProvider) {
  return provider === "impala_odbc" ? "Impala ODBC" : "Microsoft Outlook · Graph";
}

function connectionSubtitle(conn: IntegrationConnection) {
  if (conn.provider === "impala_odbc") {
    return (conn.config?.dsn as string) || conn.tenant_id;
  }
  return conn.default_mailbox || "Buzón pendiente";
}

function healthDetail(error: any) {
  const detail = error?.response?.data?.detail;
  if (typeof detail === "string") return detail;
  if (detail?.message) return detail.message;
  return error?.message ?? "No se pudo probar la conexión";
}

type ConnectionHealthResult = {
  id?: number;
  ok: boolean;
  status: string;
  message: string;
  latency_ms: number;
  checked_at: string;
};

function mergeConnectionHealth(
  conn: IntegrationConnection,
  result: ConnectionHealthResult,
  fallbackId?: number,
): IntegrationConnection {
  const resultId = result.id ?? fallbackId;
  if (resultId !== conn.id) return conn;
  return {
    ...conn,
    last_health_status: result.ok ? "ok" : "failed",
    last_health_checked_at: result.checked_at || new Date().toISOString(),
    last_health_message: result.message,
    last_health_latency_ms: Math.max(0, Number(result.latency_ms ?? 0)),
  };
}

function HealthBadge({ conn }: { conn: IntegrationConnection }) {
  const tr = useTr();
  if (conn.last_health_status === "ok") {
    return (
      <div>
        <span className="inline-flex items-center rounded bg-emerald-500/10 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
          <T es={"Estado correcto"} en={"Healthy"} />
        </span>
        <div className="mt-1 text-[11px] text-ink-muted">
          {conn.last_health_latency_ms ?? 0} <T es={"ms ·"} en={"ms ·"} /> {formatDate(conn.last_health_checked_at)}
        </div>
      </div>
    );
  }
  if (conn.last_health_status === "failed") {
    return (
      <div>
        <span className="inline-flex items-center rounded bg-rose-500/10 px-2 py-0.5 text-xs font-medium text-rose-700 dark:text-rose-300">
          <T es={"Fallando"} en={"Failing"} />
        </span>
        <div className="mt-1 max-w-xs truncate text-[11px] text-ink-muted">
          {conn.last_health_message || tr("Último health check falló", "Latest health check failed")}
        </div>
      </div>
    );
  }
  return (
    <span className="inline-flex items-center rounded bg-bg-hover px-2 py-0.5 text-xs font-medium text-ink-secondary">
      <T es={"Sin verificación"} en={"Not checked"} />
    </span>
  );
}

function ConnectionPreview({ conn }: { conn: IntegrationConnection }) {
  const statusColor =
    conn.last_health_status === "ok"
      ? "#10b981"
      : conn.last_health_status === "failed"
        ? "#f43f5e"
        : "#6366f1";
  const isOutlook = conn.provider === "microsoft_outlook";
  const detail = isOutlook
    ? conn.default_mailbox || "Buzón pendiente"
    : (conn.config?.dsn as string) || "DSN pendiente";

  return (
    <div className="relative h-32 overflow-hidden rounded-xl border border-line bg-bg-base">
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_1px_1px,rgb(var(--ink-muted)_/_0.16)_1px,transparent_0)] [background-size:18px_18px]" />
      <div
        className="absolute inset-0"
        style={{
          background: `linear-gradient(135deg, ${statusColor}18 0%, transparent 48%, rgba(14,165,233,0.1) 100%)`,
        }}
      />

      <div className="absolute left-4 top-4 flex h-11 w-11 items-center justify-center rounded-xl border border-line bg-bg-panel/90">
        {isOutlook ? <Mail className="h-5 w-5 text-sky-700 dark:text-sky-300" /> : <Database className="h-5 w-5 text-teal-700 dark:text-teal-300" />}
      </div>

      <svg className="absolute inset-0 h-full w-full" viewBox="0 0 360 128" aria-hidden="true">
        <path
          d="M76 40 C125 40 120 88 170 88 L222 88 C260 88 262 58 306 58"
          fill="none"
          stroke={statusColor}
          strokeLinecap="round"
          strokeOpacity="0.58"
          strokeWidth="3"
          strokeDasharray={conn.last_health_status === "failed" ? "7 7" : undefined}
        />
        <circle cx="170" cy="88" r="6" fill={statusColor} fillOpacity="0.9" />
        <circle cx="306" cy="58" r="6" fill={statusColor} fillOpacity="0.9" />
      </svg>

      <div className="absolute bottom-4 left-4 right-4 rounded-xl border border-line bg-bg-panel/90 p-3">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
              {providerLabel(conn.provider)}
            </div>
            <div className="mt-1 truncate font-mono text-sm font-semibold text-ink-primary">
              {detail}
            </div>
          </div>
          <div
            className="h-2.5 w-2.5 shrink-0 rounded-full"
            style={{ backgroundColor: statusColor }}
          />
        </div>
      </div>

      <div className="absolute right-3 top-3 rounded-full border border-line bg-bg-panel/90 px-2 py-0.5 text-[10px] font-semibold text-ink-secondary">
        {conn.is_active ? "Activa" : "Pausada"}
      </div>
    </div>
  );
}

function ConnectionForm({
  initial,
  onClose,
}: {
  initial: IntegrationConnection | null;
  onClose: () => void;
}) {
  const tr = useTr();
  const qc = useQueryClient();
  const tunneledAccess = isTunneledAccess();
  const { values: form, setValues: setForm, applyDefaults, accept, requestClose } = useFormDraft(
    `connection:${initial?.id ?? "new"}`, () => formFromConnection(initial),
  );
  const savedForm = initial ? formFromConnection(initial) : form;
  const [error, setError] = useState<string | null>(null);
  const odbcDsns = useQuery({
    queryKey: ["odbc-dsns"],
    queryFn: IntegrationConnectionsApi.odbcDsns,
    enabled: form.provider === "impala_odbc",
    staleTime: tunneledAccess ? 10 * 60_000 : 60_000,
  });
  const secrets = useQuery({
    queryKey: ["secrets"],
    queryFn: SecretsApi.list,
    enabled: form.provider === "microsoft_outlook",
    staleTime: tunneledAccess ? 5 * 60_000 : 30_000,
  });
  const selectableSecrets = (secrets.data ?? []).filter(
    (secret) => secret.is_active || String(secret.id) === form.client_secret_secret_id,
  );
  const discoveredImpalaDsns = odbcDsns.data?.dsns ?? [];
  const odbcDsnError = odbcDsns.isError ? healthDetail(odbcDsns.error) : null;
  const currentDsnIsMissing =
    form.dsn && discoveredImpalaDsns.length > 0 && !discoveredImpalaDsns.includes(form.dsn);

  useEffect(() => {
    if (form.provider !== "impala_odbc" || form.dsn || discoveredImpalaDsns.length === 0) {
      return;
    }
    const firstDsn = discoveredImpalaDsns[0];
    applyDefaults((current) => current.provider === "impala_odbc" && !current.dsn
      ? { ...current, dsn: firstDsn, name: firstDsn } : current);
  }, [applyDefaults, discoveredImpalaDsns, form.dsn, form.provider]);

  const save = useMutation({
    mutationFn: () => {
      if (form.provider === "microsoft_outlook") {
        const body = {
          name: form.name.trim(),
          provider: form.provider,
          tenant_id: form.tenant_id.trim(),
          client_id: form.client_id.trim(),
          default_mailbox: form.default_mailbox.trim(),
          is_active: form.is_active,
          config: form.client_secret_secret_id
            ? { client_secret_secret_id: Number(form.client_secret_secret_id) }
            : {},
        };
        if (initial) return IntegrationConnectionsApi.update(initial.id, body);
        return IntegrationConnectionsApi.create(body);
      }
      const dsn = form.dsn.trim();
      const body = {
        name: dsn,
        provider: "impala_odbc" as const,
        is_active: form.is_active,
        config: {
          dsn,
        },
      };
      if (initial) return IntegrationConnectionsApi.update(initial.id, body);
      return IntegrationConnectionsApi.create(body);
    },
    onSuccess: () => {
      accept();
      qc.invalidateQueries({ queryKey: ["integration-connections"] });
      onClose();
    },
    onError: (err: any) => {
      const detail = err?.response?.data?.detail;
      setError(typeof detail === "string" ? detail : err.message ?? "No se pudo guardar");
    },
  });

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((current) => ({ ...current, [key]: value }));

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        setError(null);
        save.mutate();
      }}
    >
      {initial && <ResourceConfigurationReview kind="connection" id={initial.id} testConnection={initial.is_active} />}
      <div>
        <label className="label"><T es="Tipo" en="Type" /></label>
        {initial ? (
          <div className="mt-1 rounded-xl border border-line bg-bg-base/70 px-3 py-2 text-sm font-semibold text-ink-primary">
            {providerLabel(form.provider)}
          </div>
        ) : (
          <select
            className="input mt-1"
            value={form.provider}
            onChange={(event) => set("provider", event.target.value as IntegrationProvider)}
          >
            <option value="impala_odbc">Impala ODBC</option>
            <option value="microsoft_outlook">Microsoft Outlook · Graph</option>
          </select>
        )}
      </div>

      {form.provider === "impala_odbc" ? <><div className="rounded-xl border border-teal-500/25 bg-teal-500/10 p-3">
        <div className="flex items-start gap-3">
          <div className="rounded-lg bg-teal-500/15 p-2 text-teal-600 dark:text-teal-300">
            <Database className="h-4 w-4" />
          </div>
          <div>
            <div className="text-sm font-semibold text-ink-primary">
              Impala ODBC local
            </div>
            <p className="mt-1 text-xs leading-5 text-ink-secondary">
              <T es={"Dagflow usa el DSN registrado en el equipo que ejecutará el flujo. Si estás preparando una entrega para malla, esta conexión queda como referencia para que el importador la remapee en su entorno."} en={"Dagflow uses the DSN registered on the machine that will run the flow. If you are preparing a delivery for mesh, this connection remains as a reference for the importer to remap in their environment."} />
            </p>
          </div>
        </div>
      </div>
      <div>
        <label className="label"><T es={"DSN Impala detectado"} en={"DSN Impala detected"} /></label>
        {discoveredImpalaDsns.length > 0 ? (
          <select
            className="input-mono mt-1"
            data-config-field="dsn"
            value={form.dsn}
            onChange={(event) => {
              const dsn = event.target.value;
              setForm((current) => ({ ...current, dsn, name: dsn }));
            }}
            required
          >
            <option value=""><T es={"Selecciona un DSN Impala"} en={"Select an Impala DSN"} /></option>
            {currentDsnIsMissing && <option value={form.dsn}>{form.dsn} <T es="(actual)" en="(current)" /></option>}
            {discoveredImpalaDsns.map((dsn) => (
              <option key={dsn} value={dsn}>
                {dsn}
              </option>
            ))}
          </select>
        ) : (
          <input
            className="input-mono mt-1"
            data-config-field="dsn"
            value={form.dsn}
            onChange={(event) => {
              const dsn = event.target.value;
              setForm((current) => ({ ...current, dsn, name: dsn }));
            }}
            placeholder="ImpalaProd"
            required
          />
        )}
        <div className="mt-2 rounded-lg border border-line bg-bg-base/60 px-3 py-2 text-xs text-ink-secondary">
          <T es={"Nombre de conexión:"} en={"Connection name:"} />{" "}
          <span className="font-mono font-semibold text-ink-primary">
            {form.dsn || tr("selecciona un DSN", "select a DSN")}
          </span>
        </div>
        <div className="helper">
          <T es={"Usuario, contraseña, driver y base se toman de la configuración ODBC del equipo."} en={"Username, password, driver and base are taken from the device's ODBC configuration."} />
        </div>
        {odbcDsns.isLoading && (
          <div className="helper"><T es={"Buscando DSN de Impala en el entorno local..."} en={"Searching for Impala DSN in the local environment..."} /></div>
        )}
        {odbcDsnError && (
          <div className="mt-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-200">
            {odbcDsnError}
          </div>
        )}
        {odbcDsns.data?.detail && (
          <div className="helper">
            {odbcDsns.data.detail}
            {odbcDsns.data.driver ? ` Fuente: ${odbcDsns.data.driver}.` : ""}
          </div>
        )}
      </div></> : <>
        <div className="rounded-xl border border-sky-500/25 bg-sky-500/10 p-3 text-sm text-ink-secondary">
          <div className="flex items-center gap-2 font-semibold text-ink-primary"><Mail className="h-4 w-4 text-sky-600 dark:text-sky-300" /> Microsoft Outlook · Graph</div>
          <p className="mt-1 text-xs leading-5"><T es="La aplicación de Microsoft Entra debe tener el permiso Mail.Send de aplicación autorizado por TI para el buzón indicado. Probar conexión comprueba la autenticación; no envía correos ni confirma Mail.Send." en="The Microsoft Entra app needs the Mail.Send application permission approved by IT for the selected mailbox. Test connection checks authentication; it does not send mail or confirm Mail.Send." /></p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="label" htmlFor="outlook-name"><T es="Nombre de conexión" en="Connection name" /></label>
            <input id="outlook-name" className="input mt-1" value={form.name} onChange={(event) => set("name", event.target.value)} placeholder="Correo corporativo" maxLength={255} required />
          </div>
          <div>
            <label className="label" htmlFor="outlook-tenant">Tenant ID</label>
            <input id="outlook-tenant" className="input-mono mt-1" value={form.tenant_id} onChange={(event) => set("tenant_id", event.target.value)} placeholder="Tenant de Microsoft Entra" maxLength={255} required />
          </div>
          <div>
            <label className="label" htmlFor="outlook-client">Client ID</label>
            <input id="outlook-client" className="input-mono mt-1" value={form.client_id} onChange={(event) => set("client_id", event.target.value)} placeholder={tr("ID de aplicación", "Application ID")} maxLength={255} required />
          </div>
          <div className="sm:col-span-2">
            <label className="label" htmlFor="outlook-mailbox"><T es="Buzón predeterminado" en="Default mailbox" /></label>
            <input id="outlook-mailbox" data-config-field="default_mailbox" className="input-mono mt-1" type="email" value={form.default_mailbox} onChange={(event) => set("default_mailbox", event.target.value)} placeholder="buzon@empresa.com" maxLength={255} required />
          </div>
          <div className="sm:col-span-2">
            <label className="label" htmlFor="outlook-secret"><T es="Client secret en Bóveda" en="Client secret in Vault" /></label>
            <select id="outlook-secret" data-config-field="client_secret_secret_id" className="input mt-1" value={form.client_secret_secret_id} onChange={(event) => set("client_secret_secret_id", event.target.value)} required={!initial || Boolean(initial.config?.client_secret_secret_id)}>
              <option value=""><T es={initial && !initial.config?.client_secret_secret_id ? "Conservar credencial heredada" : "Selecciona un secreto activo"} en={initial && !initial.config?.client_secret_secret_id ? "Keep legacy credential" : "Select an active secret"} /></option>
              {selectableSecrets.map((secret) => <option key={secret.id} value={secret.id}>{secret.name}{secret.is_active ? "" : " · inactivo"}</option>)}
            </select>
            {secrets.isError && <div className="mt-1 text-xs text-rose-600">{healthDetail(secrets.error)}</div>}
            <div className="helper"><T es="Selecciona un secreto ya creado; su valor nunca se muestra aquí." en="Select an existing secret; its value is never shown here." />{" "}<Link to="/secrets" className="font-semibold text-brand-600 underline dark:text-brand-300"><T es="Abrir Bóveda" en="Open Vault" /></Link></div>
            {initial && !initial.config?.client_secret_secret_id && <div className="helper"><T es="Esta conexión conserva una credencial heredada. Puedes migrarla seleccionando un secreto de Bóveda." en="This connection retains a legacy credential. Select a Vault secret to migrate it." /></div>}
          </div>
        </div>
      </>}

      <label className="flex items-center gap-2 text-sm text-ink-primary">
        <input
          type="checkbox"
          data-config-field="is_active"
          checked={form.is_active}
          onChange={(event) => set("is_active", event.target.checked)}
        />
        <T es={"activa"} en={"active"} />
      </label>
      {error && (
        <div className="rounded border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {initial && IMPACT_FIELDS.some((key) => form[key] !== savedForm[key]) && (
        <ResourceImpactPreview kind="connection" id={initial.id} />
      )}

      <div className="flex justify-end gap-2">
        <button type="button" className="btn-secondary" onClick={requestClose ?? onClose}>
          <T es={"Cancelar"} en={"Cancel"} />
        </button>
        <button className="btn-primary" disabled={save.isPending}>
          {save.isPending ? "Guardando..." : tr("Guardar conexión", "Save connection")}
        </button>
      </div>
    </form>
  );
}

export function ConnectionsList() {
  const tr = useTr();
  const qc = useQueryClient();
  const toast = useToast();
  const tunneledAccess = isTunneledAccess();
  const connections = useQuery({
    queryKey: ["integration-connections"],
    queryFn: IntegrationConnectionsApi.list,
    staleTime: tunneledAccess ? 5 * 60_000 : 30_000,
  });
  const [creating, setCreating] = useState(false);
  const closeForm = () => {
    setCreating(false);
    closeDetail();
  };

  const [deleteTarget, setDeleteTarget] = useState<IntegrationConnection | null>(null);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [selectedConnectionIds, setSelectedConnectionIds] = useListSelection("connections.selection");
  const [viewMode, setViewMode] = useListPreference<ViewMode>("connections.view", "cards");
  const [testingConnectionIds, setTestingConnectionIds] = useState<Set<number>>(new Set());
  const connectionList = useMemo(
    () => (connections.data ?? []).filter(isListedConnection),
    [connections.data],
  );
  const { item: editing, open: openDetail, close: closeDetail } = useListDetail(
    "connection", connectionList, connections.isSuccess && !connections.isFetching,
  );
  useRememberOpened("connection", editing?.id);
  const initialLoading = connections.isLoading && !connections.data;
  useListScroll("connections", !initialLoading);
  const activeCount = connectionList.filter((connection) => connection.is_active).length;
  const healthyCount = connectionList.filter((connection) => connection.last_health_status === "ok").length;
  const failingCount = connectionList.filter((connection) => connection.last_health_status === "failed").length;
  const selectedConnectionList = useMemo(
    () => connectionList.filter((connection) => selectedConnectionIds.has(connection.id)),
    [connectionList, selectedConnectionIds],
  );
  const selectedConnectionCount = selectedConnectionList.length;
  const allConnectionsSelected =
    connectionList.length > 0 && connectionList.every((connection) => selectedConnectionIds.has(connection.id));

  const toggleConnectionSelection = (connection: IntegrationConnection) => {
    setSelectedConnectionIds((previous) => {
      const next = new Set(previous);
      if (next.has(connection.id)) {
        next.delete(connection.id);
      } else {
        next.add(connection.id);
      }
      return next;
    });
  };

  const toggleAllConnections = () => {
    setSelectedConnectionIds((previous) => {
      if (allConnectionsSelected) return new Set();
      const next = new Set(previous);
      connectionList.forEach((connection) => next.add(connection.id));
      return next;
    });
  };
  const selectAllConnections = () => {
    setSelectedConnectionIds(new Set(connectionList.map((connection) => connection.id)));
  };

  const updateHealthCache = (results: ConnectionHealthResult[], fallbackId?: number) => {
    qc.setQueryData<IntegrationConnection[]>(["integration-connections"], (current) => {
      if (!current) return current;
      return current.map((conn) => {
        const match = results.find((result) => (result.id ?? fallbackId) === conn.id);
        return match ? mergeConnectionHealth(conn, match, fallbackId) : conn;
      });
    });
  };

  const remove = useMutation({
    mutationFn: IntegrationConnectionsApi.remove,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["integration-connections"] });
      setDeleteTarget(null);
      toast.success(tr("Conexión eliminada", "Connection deleted"));
    },
  });
  const bulkRemove = useMutation({
    mutationFn: async (connectionIds: number[]) => {
      await Promise.all(connectionIds.map((connectionId) => IntegrationConnectionsApi.remove(connectionId)));
      return connectionIds;
    },
    onSuccess: (connectionIds) => {
      qc.invalidateQueries({ queryKey: ["integration-connections"] });
      setSelectedConnectionIds(new Set());
      setBulkDeleteOpen(false);
      toast.success(tr("Conexiones eliminadas", "Connections deleted"), tr(`${connectionIds.length} conexión(es) eliminadas.`, `${connectionIds.length} connection(s) deleted.`));
    },
    onError: (err: any) => toast.error(tr("No se pudieron eliminar las conexiones", "Connections could not be deleted"), healthDetail(err)),
  });
  const test = useMutation({
    mutationFn: IntegrationConnectionsApi.test,
    onMutate: (connectionId) => {
      setTestingConnectionIds((current) => {
        const next = new Set(current);
        next.add(connectionId);
        return next;
      });
    },
    onSuccess: (result, connectionId) => {
      updateHealthCache([{ ...result, id: result.id ?? connectionId }], connectionId);
      qc.invalidateQueries({ queryKey: ["integration-connections"] });
      if (result.ok) {
        toast.success(tr("Conexión OK", "Connection OK"), `${result.latency_ms} ms`);
      } else {
        toast.error(tr("Health check falló", "Health check failed"), result.message);
      }
    },
    onError: (err: any, connectionId) => {
      const message = healthDetail(err);
      updateHealthCache(
        [{
          id: connectionId,
          ok: false,
          status: "failed",
          message,
          latency_ms: 0,
          checked_at: new Date().toISOString(),
        }],
        connectionId,
      );
      qc.invalidateQueries({ queryKey: ["integration-connections"] });
      toast.error(tr("Health check falló", "Health check failed"), message);
    },
    onSettled: (_result, _error, connectionId) => {
      setTestingConnectionIds((current) => {
        const next = new Set(current);
        next.delete(connectionId);
        return next;
      });
    },
  });
  const healthChecks = useMutation({
    mutationFn: IntegrationConnectionsApi.healthChecks,
    onSuccess: (results) => {
      updateHealthCache(results);
      qc.invalidateQueries({ queryKey: ["integration-connections"] });
      const failed = results.filter((item) => !item.ok).length;
      if (failed) {
        toast.error(tr("Health checks finalizados", "Health checks completed"), tr(`${failed} conexión(es) fallando`, `${failed} failing connection(s)`));
      } else {
        toast.success(tr("Health checks OK", "Health checks OK"), tr(`${results.length} conexión(es) verificadas`, `${results.length} connection(s) verified`));
      }
    },
    onError: (err: any) =>
      toast.error(tr("No se pudieron ejecutar health checks", "Health checks could not be executed"), healthDetail(err)),
  });

  useEffect(() => {
    if (!connections.data) return;
    const validIds = new Set(connectionList.map((connection) => connection.id));
    setSelectedConnectionIds((previous) => {
      const next = new Set([...previous].filter((connectionId) => validIds.has(connectionId)));
      return next.size === previous.size ? previous : next;
    });
  }, [connectionList, connections.data, setSelectedConnectionIds]);

  return (
    <>
      <PageHeader
        title={tr("Conexiones", "Connections")}
        subtitle={tr("Configura servicios corporativos una vez y reutilízalos en tus nodos.", "Configure corporate services once and reuse them in your nodes.")}
        actions={
          <div className="flex flex-wrap gap-2">
            <ViewModeToggle value={viewMode} onChange={setViewMode} />
            <button
              className="btn-secondary"
              onClick={() => healthChecks.mutate()}
              disabled={healthChecks.isPending}
            >
              <Activity className="h-4 w-4" />
              {healthChecks.isPending ? "Verificando..." : "Health checks"}
            </button>
            <button className="new-entity-btn" onClick={() => setCreating(true)}>
              <Plus aria-hidden="true" />
              <T es={"Nueva conexión"} en={"New connection"} />
            </button>
          </div>
        }
      />

      {connections.isError && (
        <ListLoadError message={tr("No se pudieron cargar las conexiones.", "Connections could not be loaded.")}
          onRetry={() => void connections.refetch()} retrying={connections.isFetching} />
      )}
      {initialLoading ? (
        <PageLoading
          variant="panel"
          title={tr("Cargando conexiones", "Loading connections")}
          description={tr("Consultando conexiones corporativas y estado operativo.", "Consulting corporate connections and operational status.")}
        />
      ) : connections.isError && !connectionList.length ? null : connectionList.length === 0 ? (
        <EmptyState
          title={tr("Sin conexiones todavía", "No connections yet")}
          description={tr("Crea conexiones Impala ODBC o Microsoft Outlook para reutilizarlas en tus flujos.", "Create Impala ODBC or Microsoft Outlook connections to reuse in your workflows.")}
          action={
            <button className="new-entity-btn" onClick={() => setCreating(true)}>
              <Plus aria-hidden="true" /> <T es={"Crear conexión"} en={"Create connection"} />
            </button>
          }
        />
      ) : (
        <div className="space-y-5">
          {selectedConnectionCount > 0 && (
            <section className="flex flex-col gap-3 rounded-2xl border border-rose-200/70 bg-rose-50/90 p-3 shadow-card dark:border-brand-400/35 dark:bg-slate-950 dark:shadow-[0_18px_50px_-32px_rgba(0,0,0,0.92)] sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rose-500/10 text-rose-500 dark:bg-brand-400/15 dark:text-brand-200">
                  <CheckCircle2 className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-bold text-slate-900 dark:text-slate-50">
                    {selectedConnectionCount} <T es={"conexión(es) seleccionada(s)"} en={"selected connection(s)"} />
                  </div>
                  <div className="truncate text-xs text-slate-600 dark:text-slate-300">
                    {selectedConnectionList.map((connection) => connection.name).slice(0, 3).join(", ")}
                    {selectedConnectionCount > 3 ? ` +${selectedConnectionCount - 3}` : ""}
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  className="btn-secondary"
                  onClick={selectAllConnections}
                  disabled={allConnectionsSelected || connectionList.length === 0 || bulkRemove.isPending}
                >
                  <CheckCircle2 className="h-4 w-4" />
                  {allConnectionsSelected ? "Todas seleccionadas" : tr("Seleccionar todas", "Select all")}
                </button>
                <button
                  className="btn-secondary"
                  onClick={() => setSelectedConnectionIds(new Set())}
                  disabled={bulkRemove.isPending}
                >
                  <XCircle className="h-4 w-4" />
                  <T es={"Limpiar"} en={"Clear"} />
                </button>
                <button
                  className="btn-danger"
                  onClick={() => setBulkDeleteOpen(true)}
                  disabled={bulkRemove.isPending}
                >
                  <Trash2 className="h-4 w-4" />
                  <T es={"Eliminar seleccionadas"} en={"Delete selected"} />
                </button>
              </div>
            </section>
          )}
          <section className="grid grid-cols-1 gap-3 md:grid-cols-4">
            <div className="rounded-2xl border border-line bg-bg-panel p-4 shadow-card">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-500/10 text-brand-700 dark:text-brand-300">
                  <Wifi className="h-5 w-5" />
                </div>
                <div>
                  <div className="text-2xl font-bold text-ink-primary">{connectionList.length}</div>
                  <div className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                    <T es={"Conexiones"} en={"Connections"} />
                  </div>
                </div>
              </div>
            </div>
            <div className="rounded-2xl border border-line bg-bg-panel p-4 shadow-card">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="h-5 w-5" />
                </div>
                <div>
                  <div className="text-2xl font-bold text-ink-primary">{healthyCount}</div>
                  <div className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                    <T es={"Estado correcto"} en={"Healthy"} />
                  </div>
                </div>
              </div>
            </div>
            <div className="rounded-2xl border border-line bg-bg-panel p-4 shadow-card">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-500/10 text-sky-700 dark:text-sky-300">
                  <ShieldCheck className="h-5 w-5" />
                </div>
                <div>
                  <div className="text-2xl font-bold text-ink-primary">{activeCount}</div>
                  <div className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                    <T es={"Activas"} en={"Active"} />
                  </div>
                </div>
              </div>
            </div>
            <div className="rounded-2xl border border-line bg-bg-panel p-4 shadow-card">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-rose-500/10 text-rose-700 dark:text-rose-300">
                  <Activity className="h-5 w-5" />
                </div>
                <div>
                  <div className="text-2xl font-bold text-ink-primary">{failingCount}</div>
                  <div className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                    <T es={"Fallando"} en={"Failing"} />
                  </div>
                </div>
              </div>
            </div>
          </section>

          {viewMode === "cards" ? (
          <section
            className="grid justify-start gap-4"
            style={{ gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 320px), 390px))" }}
          >
            {connectionList.map((conn) => {
              const Icon = conn.provider === "microsoft_outlook" ? Mail : Database;
              const isTesting = testingConnectionIds.has(conn.id);
              const provider = providerLabel(conn.provider);
              const defaultUse =
                conn.provider === "impala_odbc"
                  ? ((conn.config?.dsn as string) || conn.tenant_id || "DSN no definido")
                  : (conn.default_mailbox || "Buzón no definido");
              const healthTone =
                conn.last_health_status === "ok"
                  ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                  : conn.last_health_status === "failed"
                    ? "border-rose-500/25 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                    : "border-line bg-bg-base text-ink-secondary";
              const connectionSelected = selectedConnectionIds.has(conn.id);

              return (
                <article
                  key={conn.id}
                  className={`group relative overflow-hidden rounded-2xl border bg-bg-panel shadow-card transition-all duration-200 hover:-translate-y-0.5 hover:border-brand-500/40 hover:shadow-glow ${
                    connectionSelected ? "border-rose-300 ring-2 ring-rose-200/60" : "border-line"
                  }`}
                >
                  <div className={`h-0.5 ${conn.provider === "microsoft_outlook" ? "bg-sky-400/80" : "bg-teal-400/80"}`} />
                  <div className="p-4">
                    <div className="mb-3 flex items-center gap-3">
                      <label
                        className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-line bg-bg-panel/95 shadow-sm transition-colors hover:border-brand-500/50"
                        title={tr("Seleccionar conexión", "Select connection")}
                        onClick={(event) => event.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          className="h-4 w-4 rounded border-line text-brand-500 focus:ring-brand-500"
                          checked={connectionSelected}
                          onChange={() => toggleConnectionSelection(conn)}
                          aria-label={tr(`Seleccionar ${conn.name}`, `Select ${conn.name}`)}
                        />
                      </label>
                    </div>
                    <ConnectionPreview conn={conn} />

                    <div className="mt-4 flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-bg-base px-2.5 py-1 text-xs font-semibold text-ink-secondary">
                        <Icon className="h-3.5 w-3.5" />
                        {provider}
                      </span>
                      <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold ${healthTone}`}>
                        <span className="h-1.5 w-1.5 rounded-full bg-current" />
                        {conn.last_health_status === "ok"
                          ? "Health OK"
                          : conn.last_health_status === "failed"
                            ? "Fallando"
                            : tr("Sin check", "Not checked")}
                      </span>
                    </div>

                    <div className="mt-4 min-h-[76px]">
                      <h2 className="line-clamp-1 text-lg font-semibold text-ink-primary transition-colors group-hover:text-brand-300">
                        {conn.name}
                      </h2>
                      <p className="mt-2 line-clamp-2 text-sm leading-6 text-ink-secondary">
                        {connectionSubtitle(conn)}
                      </p>
                    </div>

                    <div className="mt-4 rounded-xl border border-line bg-bg-base/60 p-3">
                      <div className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                        <T es="Uso por defecto" en="Default" />
                      </div>
                      <div className="mt-1 truncate font-mono text-sm text-ink-primary">
                        {defaultUse}
                      </div>
                    </div>

                    <div className="mt-4 flex items-center justify-between gap-3 border-t border-line pt-4">
                      <div className="flex min-w-0 items-center gap-2 text-xs text-ink-secondary">
                        <Clock3 className="h-4 w-4 shrink-0 text-ink-muted" />
                        <span className="truncate">
                          {conn.last_health_checked_at
                            ? formatDate(conn.last_health_checked_at)
                            : tr("Sin health check", "No health check")}
                        </span>
                      </div>
                      <button
                        className="inline-flex items-center gap-1.5 rounded-lg bg-brand-500 px-3 py-2 text-sm font-semibold text-white shadow-glow transition-transform group-hover:translate-x-0.5 disabled:cursor-not-allowed disabled:opacity-50"
                        onClick={() => test.mutate(conn.id)}
                        disabled={isTesting || healthChecks.isPending}
                      >
                        {isTesting ? "Probando..." : tr("Probar conexión", "Test connection")}
                        <ArrowRight className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 border-t border-line bg-bg-base/45 px-4 py-3">
                    <HealthBadge conn={conn} />
                    <div className="flex items-center gap-1">
                      <button className="btn-ghost" onClick={() => openDetail(conn)} title={tr("Editar", "Edit")}>
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button
                        className="btn-ghost text-rose-600 hover:bg-rose-500/10"
                        onClick={() => setDeleteTarget(conn)}
                        title={tr("Eliminar", "Eliminate")}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </section>
          ) : (
          <section className="overflow-hidden rounded-2xl border border-line bg-bg-panel shadow-card">
            <div className="grid grid-cols-[44px_1.3fr_0.9fr_0.8fr_1.2fr_1fr_auto] gap-3 border-b border-line bg-bg-base/55 px-4 py-3 text-[11px] font-bold uppercase tracking-wide text-ink-muted">
              <div className="flex items-center justify-center">
                <input
                  type="checkbox"
                  className="h-4 w-4 rounded border-line text-brand-500 focus:ring-brand-500"
                  checked={allConnectionsSelected}
                  onChange={toggleAllConnections}
                  aria-label={tr("Seleccionar todas las conexiones", "Select all connections")}
                />
              </div>
              <div><T es={"Conexión"} en={"Connection"} /></div>
              <div><T es="Tipo" en="Type" /></div>
              <div><T es={"Estado"} en={"Status"} /></div>
              <div><T es="Uso por defecto" en="Default" /></div>
              <div><T es={"Último check"} en={"Last check"} /></div>
              <div className="text-right"><T es={"Acciones"} en={"Actions"} /></div>
            </div>
            <div className="divide-y divide-line">
              {connectionList.map((conn) => {
                const Icon = conn.provider === "microsoft_outlook" ? Mail : Database;
                const isTesting = testingConnectionIds.has(conn.id);
                const provider = providerLabel(conn.provider);
                const defaultUse =
                  conn.provider === "impala_odbc"
                    ? ((conn.config?.dsn as string) || conn.tenant_id || "DSN no definido")
                    : (conn.default_mailbox || "Buzón no definido");
                const healthTone =
                  conn.last_health_status === "ok"
                    ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                    : conn.last_health_status === "failed"
                    ? "border-rose-500/25 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                      : "border-line bg-bg-base text-ink-secondary";
                const connectionSelected = selectedConnectionIds.has(conn.id);

                return (
                  <div
                    key={conn.id}
                    className={`grid grid-cols-[44px_1.3fr_0.9fr_0.8fr_1.2fr_1fr_auto] items-center gap-3 px-4 py-3 transition-colors hover:bg-bg-hover/70 ${
                      connectionSelected ? "bg-rose-50/70" : ""
                    }`}
                  >
                    <div className="flex items-center justify-center">
                      <input
                        type="checkbox"
                        className="h-4 w-4 rounded border-line text-brand-500 focus:ring-brand-500"
                        checked={connectionSelected}
                        onChange={() => toggleConnectionSelection(conn)}
                        aria-label={tr(`Seleccionar ${conn.name}`, `Select ${conn.name}`)}
                      />
                    </div>
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold text-ink-primary">
                        {conn.name}
                      </div>
                      <div className="mt-0.5 truncate text-xs text-ink-secondary">
                        {connectionSubtitle(conn)}
                      </div>
                    </div>
                    <div>
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-bg-base px-2 py-0.5 text-xs font-semibold text-ink-secondary">
                        <Icon className="h-3.5 w-3.5" />
                        {provider}
                      </span>
                    </div>
                    <div>
                      <span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-semibold ${healthTone}`}>
                        <span className="h-1.5 w-1.5 rounded-full bg-current" />
                        {conn.last_health_status === "ok"
                          ? "OK"
                          : conn.last_health_status === "failed"
                            ? "Falla"
                            : tr("Sin check", "Not checked")}
                      </span>
                    </div>
                    <div className="truncate font-mono text-xs text-ink-secondary">
                      {defaultUse}
                    </div>
                    <div className="truncate text-xs text-ink-secondary">
                      {conn.last_health_checked_at ? formatDate(conn.last_health_checked_at) : tr("Sin health check", "No health check")}
                    </div>
                    <div className="flex justify-end gap-1">
                      <button
                        className="btn-ghost text-emerald-500 hover:bg-emerald-500/10"
                        onClick={() => test.mutate(conn.id)}
                        disabled={isTesting || healthChecks.isPending}
                        title={isTesting ? tr("Probando esta conexión", "Testing this connection") : tr("Probar conexión", "Test connection")}
                      >
                        <Activity className={`h-4 w-4 ${isTesting ? "animate-spin" : ""}`} />
                      </button>
                      <button className="btn-ghost" onClick={() => openDetail(conn)} title={tr("Editar", "Edit")}>
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button
                        className="btn-ghost text-rose-600 hover:bg-rose-500/10"
                        onClick={() => setDeleteTarget(conn)}
                        title={tr("Eliminar", "Eliminate")}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
          )}
        </div>
      )}

      <DraftModal
        open={creating || editing !== null}
        onClose={closeForm}
        title={editing ? tr(`Editar conexión: ${editing.name}`, `Edit connection: ${editing.name}`) : tr("Nueva conexión", "New connection")}
        widthClassName="max-w-3xl"
      >
        <ConnectionForm
          key={editing?.id ?? "new"}
          initial={editing}
          onClose={closeForm}
        />
      </DraftModal>
      <ConfirmDialog
        open={deleteTarget !== null}
        title={tr("Eliminar conexión", "Delete connection")}
        description={
          deleteTarget
            ? tr(`Se eliminará "${deleteTarget.name}". Los nodos que dependan de esta conexión podrían quedar sin configuración.`, `"${deleteTarget.name}" will be removed. Nodes that depend on this connection could be left unconfigured.`)
            : ""
        }
        details={deleteTarget && <ResourceImpactPreview kind="connection" id={deleteTarget.id} />}
        confirmLabel={remove.isPending ? "Eliminando..." : tr("Eliminar", "Eliminate")}
        loading={remove.isPending}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) remove.mutate(deleteTarget.id);
        }}
      />
      <ConfirmDialog
        open={bulkDeleteOpen}
        title={tr("Eliminar conexiones seleccionadas", "Delete selected connections")}
        description={tr(`Se eliminarán ${selectedConnectionCount} conexión(es). Los nodos que dependan de ellas podrían quedar sin configuración.`, `${selectedConnectionCount} connection(s) will be deleted. Nodes that depend on them could be left without configuration.`)}
        confirmLabel={bulkRemove.isPending ? "Eliminando..." : tr("Eliminar seleccionadas", "Delete selected")}
        loading={bulkRemove.isPending}
        onCancel={() => setBulkDeleteOpen(false)}
        onConfirm={() => {
          const ids = selectedConnectionList.map((connection) => connection.id);
          if (ids.length > 0) bulkRemove.mutate(ids);
        }}
      />
    </>
  );
}
