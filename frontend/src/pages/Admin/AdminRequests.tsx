import { T, useTr } from "../../lib/i18n";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  Boxes,
  CheckCircle2,
  Clock,
  ExternalLink,
  Eye,
  GitBranch,
  KeyRound,
  PlugZap,
  ShieldCheck,
  XCircle,
} from "lucide-react";

import { Modal } from "../../components/Modal";
import { PageLoading } from "../../components/PageLoading";
import { PageHeader } from "../../components/PageHeader";
import { useToast } from "../../components/Toast";
import { AdminApi, IntegrationConnectionsApi, ProjectsApi, SecretsApi } from "../../lib/api";
import { friendlyErrorMessage } from "../../lib/errors";
import { formatDate } from "../../lib/format";
import { isTunneledAccess, pollInterval } from "../../lib/networkProfile";
import type {
  AdminRequest,
  AdminRequestStatus,
  AdminResourceMapping,
  IntegrationConnection,
  Project,
  Secret,
} from "../../lib/types";

const STATUS_LABELS: Record<AdminRequestStatus, string> = {
  pending: "Pendiente",
  approved: "Aprobada",
  rejected: "Rechazada",
  in_progress: "En proceso",
  configured: "Configurada",
  cancelled: "Cancelada",
};

function normalizeStatus(status: unknown): AdminRequestStatus {
  const value = String(status ?? "pending").toLowerCase();
  if (
    value === "approved" ||
    value === "rejected" ||
    value === "in_progress" ||
    value === "configured" ||
    value === "cancelled"
  ) {
    return value;
  }
  return "pending";
}

function statusClass(status: AdminRequestStatus) {
  if (status === "pending") return "bg-amber-500/10 text-amber-700 dark:text-amber-300";
  if (status === "approved") return "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
  if (status === "configured") return "bg-teal-500/10 text-teal-700 dark:text-teal-300";
  if (status === "rejected") return "bg-rose-500/10 text-rose-700 dark:text-rose-300";
  if (status === "cancelled") return "bg-slate-500/10 text-slate-600 dark:text-slate-300";
  return "bg-sky-500/10 text-sky-700 dark:text-sky-300";
}

function statusNoticeClass(status: AdminRequestStatus) {
  if (status === "approved") return "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
  if (status === "configured") return "border-teal-500/30 bg-teal-500/10 text-teal-700 dark:text-teal-300";
  if (status === "rejected") return "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300";
  if (status === "cancelled") return "border-slate-500/30 bg-slate-500/10 text-slate-600 dark:text-slate-300";
  if (status === "in_progress") return "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300";
  return "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300";
}

function requestPublicId(request: AdminRequest) {
  return request.request_uid || `REQ-SRV-${request.id}`;
}

function JsonBlock({ value }: { value: unknown }) {
  const json = (() => {
    try {
      return JSON.stringify(value ?? {}, null, 2);
    } catch {
      return "No se pudo serializar este detalle.";
    }
  })();
  return (
    <pre className="max-h-72 overflow-auto rounded-lg border border-line bg-bg-base p-3 text-xs text-ink-secondary">
      {json}
    </pre>
  );
}

function asDisplayText(value: unknown, fallback: string) {
  if (value == null || value === "") return fallback;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  try {
    return JSON.stringify(value);
  } catch {
    return fallback;
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function emptyResourceMapping(): AdminResourceMapping {
  return { projects: {}, connections: {}, secrets: {} };
}

function resourceId(item: unknown): string {
  if (typeof item === "number" || typeof item === "string") return String(item);
  const record = asRecord(item);
  return String(record.id ?? "");
}

function numericMapping(value: unknown): Record<string, number> {
  const result: Record<string, number> = {};
  Object.entries(asRecord(value)).forEach(([key, rawValue]) => {
    const parsed = Number(rawValue);
    if (Number.isFinite(parsed) && parsed > 0) {
      result[key] = parsed;
    }
  });
  return result;
}

function mappingFromRequest(request: AdminRequest | null): AdminResourceMapping {
  const payload = asRecord(request?.payload);
  const mapping = asRecord(payload.resource_mapping);
  return {
    projects: numericMapping(mapping.projects),
    connections: numericMapping(mapping.connections),
    secrets: numericMapping(mapping.secrets),
  };
}

function mergeMapping(
  mapping: AdminResourceMapping,
  section: keyof AdminResourceMapping,
  sourceId: string,
  targetId: string,
): AdminResourceMapping {
  const next = {
    projects: { ...mapping.projects },
    connections: { ...mapping.connections },
    secrets: { ...mapping.secrets },
  };
  if (targetId) {
    next[section][sourceId] = Number(targetId);
  } else {
    delete next[section][sourceId];
  }
  return next;
}

function WorkflowAccessPanel({
  request,
  resourceMapping,
  onResourceMappingChange,
}: {
  request: AdminRequest;
  resourceMapping: AdminResourceMapping;
  onResourceMappingChange: (mapping: AdminResourceMapping) => void;
}) {
  const tr = useTr();
  const detected = asRecord(request.detected_changes);
  const config = asRecord(detected.configuration);
  const connections = asArray(detected.connections);
  const secrets = asArray(detected.secrets);
  const projects = asArray(detected.projects);
  const runtimeNodes = asArray(config.local_runtime_nodes);
  const requestStatus = normalizeStatus(request.status);
  const isConfiguration = request.request_type === "mesh_configuration";
  const payload = asRecord(request.payload);
  const operationalWorkflowId = Number(payload.operational_workflow_id || 0) || null;
  const sourceWorkflowId = Number(payload.source_workflow_id || request.workflow_id || 0) || null;
  const workflowRouteId = operationalWorkflowId ?? sourceWorkflowId ?? request.workflow_id;
  const workflowButtonLabel = operationalWorkflowId ? "Abrir copia operativa" : "Abrir flujo original";
  const snapshotChecksum = asDisplayText(payload.workflow_snapshot_checksum, "");
  const snapshotCreatedAt = asDisplayText(payload.workflow_snapshot_created_at, "");

  return (
    <div className="rounded-xl border border-line bg-bg-hover/30 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-sm font-semibold text-ink-primary">
            <ShieldCheck className="h-4 w-4 text-brand-400" />
            <T es={"Handoff operativo de malla"} en={"Mesh Operational Handoff"} />
          </div>
          <p className="mt-1 max-w-2xl text-sm leading-5 text-ink-secondary">
            <T
              es="El admin debe revisar el flujo completo, configurar recursos locales de ejecución y dejar conexiones y bóveda de secretos listos antes de aprobar."
              en="The admin must review the entire workflow, configure local execution resources, and prepare connections and the secrets vault before approval."
            />
          </p>
        </div>
        {workflowRouteId && (
          <Link className="btn-primary" to={`/workflows/${workflowRouteId}`}>
            <GitBranch className="h-4 w-4" />
            {workflowButtonLabel}
            <ExternalLink className="h-3.5 w-3.5" />
          </Link>
        )}
      </div>

      {isConfiguration && (
        <div className="mt-4 rounded-lg border border-brand-500/25 bg-brand-500/10 px-3 py-2 text-sm text-brand-900 dark:text-brand-100">
          <T es={"La aprobación usa una copia congelada del flujo enviada con la solicitud. Los cambios posteriores del solicitante no modifican la copia operativa que queda en malla."} en={"The approval uses a frozen copy of the flow sent with the request. Subsequent changes by the requester do not modify the operational copy that remains in mesh."} />
          {snapshotChecksum && (
            <span className="ml-1 font-mono text-xs text-brand-700 dark:text-brand-200">
              <T es={"Instantánea"} en={"Snapshot"} /> {snapshotChecksum.slice(0, 12)}
              {snapshotCreatedAt ? ` · ${formatDate(snapshotCreatedAt)}` : ""}
            </span>
          )}
        </div>
      )}

      <div className="mt-4 grid gap-3 md:grid-cols-4">
        <div className="rounded-lg border border-line bg-bg-panel p-3">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-ink-muted">
            <PlugZap className="h-3.5 w-3.5" />
            <T es={"Conexiones"} en={"Connections"} />
          </div>
          <div className="mt-2 text-2xl font-semibold text-ink-primary">{connections.length}</div>
        </div>
        <div className="rounded-lg border border-line bg-bg-panel p-3">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-ink-muted">
            <KeyRound className="h-3.5 w-3.5" />
            <T es={"Bóveda"} en={"Vault"} />
          </div>
          <div className="mt-2 text-2xl font-semibold text-ink-primary">{secrets.length}</div>
        </div>
        <div className="rounded-lg border border-line bg-bg-panel p-3">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-ink-muted">
            <Boxes className="h-3.5 w-3.5" />
            <T es={"Proyectos"} en={"Projects"} />
          </div>
          <div className="mt-2 text-2xl font-semibold text-ink-primary">{projects.length}</div>
        </div>
        <div className="rounded-lg border border-line bg-bg-panel p-3">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-ink-muted">
            <GitBranch className="h-3.5 w-3.5" />
            <T es={"Nodos de ejecución"} en={"Runtime nodes"} />
          </div>
          <div className="mt-2 text-2xl font-semibold text-ink-primary">{runtimeNodes.length}</div>
        </div>
      </div>

      <div className="mt-4 grid gap-3 md:grid-cols-2">
        <div className="rounded-lg border border-line bg-bg-panel p-3">
          <div className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
            <T es={"Recursos que debe validar el admin"} en={"Resources that the admin must validate"} />
          </div>
          <div className="mt-3 space-y-2 text-sm">
            <div className="flex items-center justify-between gap-3">
              <span className="text-ink-secondary"><T es={"Conexiones del entorno admin"} en={"admin environment connections"} /></span>
              <Link className="btn-secondary" to="/connections">
                <T es={"Abrir conexiones"} en={"Open connections"} />
              </Link>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-ink-secondary"><T es={"Secretos disponibles para ejecución"} en={"Secrets available for execution"} /></span>
              <Link className="btn-secondary" to="/secrets">
                <T es={"Abrir vault"} en={"Open vault"} />
              </Link>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-ink-secondary"><T es={"Calendarización y estado operativo"} en={"Schedule and operational status"} /></span>
              <Link className="btn-secondary" to="/schedules">
                <T es={"Ver calendarizaciones"} en={"See schedules"} />
              </Link>
            </div>
          </div>
        </div>

        <div className="rounded-lg border border-line bg-bg-panel p-3">
          <div className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
            <T es={"Resultado al aprobar"} en={"Result upon approval"} />
          </div>
          <div className="mt-3 space-y-2 text-sm text-ink-secondary">
            <div className="flex gap-2">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
              <span><T es={"El admin podrá abrir y configurar el flujo completo."} en={"The admin will be able to open and configure the entire flow."} /></span>
            </div>
            {isConfiguration && (
              <div className="flex gap-2">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                <span><T es={"La calendarización de malla queda bajo ownership operativo del admin."} en={"Mesh scheduling remains under the operational ownership of the admin."} /></span>
              </div>
            )}
            <div className="flex gap-2">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
              <span><T es="El solicitante conserva trazabilidad; sus ediciones posteriores no alteran la copia operativa." en="The requester retains traceability; later edits do not alter the operational copy." /></span>
            </div>
            {requestStatus !== "pending" && (
              <div className={`rounded-md border px-3 py-2 ${statusNoticeClass(requestStatus)}`}>
                <T es={"Solicitud"} en={"Request"} /> {STATUS_LABELS[requestStatus].toLowerCase()}.
              </div>
            )}
          </div>
        </div>
      </div>

      {(projects.length > 0 || connections.length > 0 || secrets.length > 0 || runtimeNodes.length > 0) && (
        <div className="mt-4 grid gap-3 md:grid-cols-3">
          <ResourceList title={tr("Proyectos detectados", "Detected projects")} items={projects} />
          <ResourceList title={tr("Conexiones detectadas", "Connections detected")} items={connections} />
          <ResourceList title={tr("Secretos detectados", "Secrets detected")} items={secrets} />
          <ResourceList title={tr("Nodos a revisar", "Nodes to review")} items={runtimeNodes} />
        </div>
      )}
      {isConfiguration && (projects.length > 0 || connections.length > 0 || secrets.length > 0) && (
        <ResourceMappingPanel
          projects={projects}
          connections={connections}
          secrets={secrets}
          mapping={resourceMapping}
          onChange={onResourceMappingChange}
        />
      )}
    </div>
  );
}

function ResourceList({ title, items }: { title: string; items: unknown[] }) {
  return (
    <div className="rounded-lg border border-line bg-bg-panel p-3">
      <div className="text-xs font-semibold uppercase tracking-wide text-ink-muted">{title}</div>
      <div className="mt-2 space-y-1.5">
        {items.length === 0 ? (
          <div className="text-xs text-ink-muted"><T es={"Sin elementos detectados."} en={"No elements detected."} /></div>
        ) : (
          items.slice(0, 8).map((item, index) => {
            const record = asRecord(item);
            const label = asDisplayText(record.name ?? item, `Elemento ${index + 1}`);
            const meta = record.repo_url
              ? `Azure DevOps · ${asDisplayText(record.repo_branch, "branch default")}`
              : record.requires_project_transfer
                ? "Proyecto local del solicitante"
                : record.provider
                  ? String(record.provider)
                  : record.source
                    ? String(record.source)
                    : record.id
                      ? `#${record.id}`
                      : "";
            const repoUrl = asDisplayText(record.repo_url, "");
            const warning = asDisplayText(record.warning, "");
            return (
              <div key={`${label}-${index}`} className="rounded-md border border-line bg-bg-hover/40 px-2 py-1.5">
                <div className="truncate text-xs font-semibold text-ink-primary">{label}</div>
                {meta && <div className="truncate text-[11px] text-ink-muted">{meta}</div>}
                {repoUrl && <div className="mt-1 break-all font-mono text-[10px] text-ink-secondary">{repoUrl}</div>}
                {warning && <div className="mt-1 text-[10px] leading-4 text-amber-700 dark:text-amber-300">{warning}</div>}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

function ResourceMappingPanel({
  projects,
  connections,
  secrets,
  mapping,
  onChange,
}: {
  projects: unknown[];
  connections: unknown[];
  secrets: unknown[];
  mapping: AdminResourceMapping;
  onChange: (mapping: AdminResourceMapping) => void;
}) {
  const tr = useTr();
  const projectOptions = useQuery({ queryKey: ["projects"], queryFn: ProjectsApi.list });
  const connectionOptions = useQuery({ queryKey: ["integration-connections"], queryFn: IntegrationConnectionsApi.list });
  const secretOptions = useQuery({ queryKey: ["secrets"], queryFn: SecretsApi.list });

  return (
    <div className="mt-4 rounded-xl border border-brand-500/25 bg-brand-500/5 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-sm font-semibold text-ink-primary">
            <ShieldCheck className="h-4 w-4 text-brand-500" />
            <T es={"Mapeo de recursos del entorno admin"} en={"Admin environment resource mapping"} />
          </div>
          <p className="mt-1 max-w-3xl text-sm leading-5 text-ink-secondary">
            <T
              es="Antes de aprobar, reemplaza los recursos del solicitante por equivalentes disponibles en el entorno del administrador o servidor."
              en="Before approval, replace the requester's resources with equivalents available in the admin or server environment."
            />
          </p>
        </div>
      </div>
      <div className="mt-4 grid gap-3 lg:grid-cols-3">
        <MappingGroup<Project>
          title={tr("Proyectos", "Projects")}
          sourceItems={projects}
          targetItems={projectOptions.data ?? []}
          section="projects"
          mapping={mapping}
          onChange={onChange}
          targetLabel={(item) => item.name}
          targetMeta={(item) => item.source}
        />
        <MappingGroup<IntegrationConnection>
          title={tr("Conexiones", "Connections")}
          sourceItems={connections}
          targetItems={connectionOptions.data ?? []}
          section="connections"
          mapping={mapping}
          onChange={onChange}
          targetLabel={(item) => item.name}
          targetMeta={(item) => item.provider}
          filterTarget={(source, target) => {
            const provider = asRecord(source).provider;
            return !provider || String(provider) === target.provider;
          }}
        />
        <MappingGroup<Secret>
          title={tr("Bóveda", "Vault")}
          sourceItems={secrets}
          targetItems={secretOptions.data ?? []}
          section="secrets"
          mapping={mapping}
          onChange={onChange}
          targetLabel={(item) => item.name}
          targetMeta={(item) => item.description ?? `#${item.id}`}
        />
      </div>
    </div>
  );
}

function MappingGroup<T extends { id: number }>({
  title,
  sourceItems,
  targetItems,
  section,
  mapping,
  onChange,
  targetLabel,
  targetMeta,
  filterTarget,
}: {
  title: string;
  sourceItems: unknown[];
  targetItems: T[];
  section: keyof AdminResourceMapping;
  mapping: AdminResourceMapping;
  onChange: (mapping: AdminResourceMapping) => void;
  targetLabel: (item: T) => string;
  targetMeta?: (item: T) => string | null | undefined;
  filterTarget?: (source: unknown, target: T) => boolean;
}) {
  return (
    <div className="rounded-lg border border-line bg-bg-panel p-3">
      <div className="text-xs font-semibold uppercase tracking-wide text-ink-muted">{title}</div>
      <div className="mt-3 space-y-3">
        {sourceItems.length === 0 ? (
          <div className="rounded-md border border-line bg-bg-hover/40 px-2 py-2 text-xs text-ink-muted">
            <T es={"Sin recursos detectados."} en={"No resources detected."} />
          </div>
        ) : (
          sourceItems.map((source, index) => {
            const id = resourceId(source);
            const record = asRecord(source);
            const sourceLabel = asDisplayText(record.name ?? source, `Recurso ${index + 1}`);
            const sourceMeta = record.repo_url
              ? `Azure DevOps · ${asDisplayText(record.repo_branch, "branch default")}`
              : record.requires_project_transfer
                ? "Proyecto local del solicitante"
                : record.provider ?? record.source ?? (id ? `#${id}` : "");
            const sourceDetail = asDisplayText(record.repo_url ?? record.warning, "");
            const options = filterTarget ? targetItems.filter((target) => filterTarget(source, target)) : targetItems;
            return (
              <div key={`${section}-${id || index}`} className="rounded-md border border-line bg-bg-hover/30 p-2">
                <div className="mb-2 min-w-0">
                  <div className="truncate text-xs font-semibold text-ink-primary">{sourceLabel}</div>
                  {sourceMeta && <div className="truncate text-[11px] text-ink-muted">{String(sourceMeta)}</div>}
                  {sourceDetail && <div className="mt-1 line-clamp-2 text-[10px] leading-4 text-ink-secondary">{sourceDetail}</div>}
                </div>
                <select
                  className="input h-9 text-xs"
                  value={id ? mapping[section][id] ?? "" : ""}
                  onChange={(event) => onChange(mergeMapping(mapping, section, id, event.target.value))}
                  disabled={!id}
                >
                  <option value=""><T es={"Selecciona recurso admin"} en={"Select resource admin"} /></option>
                  {options.map((target) => (
                    <option key={target.id} value={target.id}>
                      {targetLabel(target)}{targetMeta?.(target) ? ` · ${targetMeta?.(target)}` : ""}
                    </option>
                  ))}
                </select>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

export function AdminRequestsPage() {
  const tr = useTr();
  const qc = useQueryClient();
  const toast = useToast();
  const tunneledAccess = isTunneledAccess();
  const [status, setStatus] = useState<AdminRequestStatus | "">("pending");
  const [selected, setSelected] = useState<AdminRequest | null>(null);
  const [comment, setComment] = useState("");
  const [resourceMapping, setResourceMapping] = useState<AdminResourceMapping>(() => emptyResourceMapping());
  const requests = useQuery({
    queryKey: ["admin-requests", status],
    queryFn: () => AdminApi.requests(status || undefined),
    refetchInterval: tunneledAccess ? false : pollInterval(15_000, 45_000),
    staleTime: tunneledAccess ? 2 * 60_000 : 15_000,
  });
  const rows = Array.isArray(requests.data) ? requests.data : [];
  const initialLoading = requests.isLoading && !requests.data;
  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["admin-requests"] });
    qc.invalidateQueries({ queryKey: ["admin-requests-count"] });
  };
  const approve = useMutation({
    mutationFn: (request: AdminRequest) =>
      AdminApi.approveRequest(
        request.id,
        comment.trim() || null,
        request.request_type === "mesh_configuration" ? resourceMapping : null,
    ),
    onSuccess: (request) => {
      toast.success(tr("Solicitud aprobada", "Request approved"), requestPublicId(request));
      setSelected(null);
      setComment("");
      setResourceMapping(emptyResourceMapping());
      invalidate();
    },
    onError: (err: any) => toast.error(tr("No se pudo aprobar", "Could not approve"), friendlyErrorMessage(err, "La solicitud no pudo aprobarse.")),
  });
  const reject = useMutation({
    mutationFn: (request: AdminRequest) => AdminApi.rejectRequest(request.id, comment.trim() || null),
    onSuccess: (request) => {
      toast.success(tr("Solicitud rechazada", "Request rejected"), requestPublicId(request));
      setSelected(null);
      setComment("");
      setResourceMapping(emptyResourceMapping());
      invalidate();
    },
    onError: (err: any) => toast.error(tr("No se pudo rechazar", "Could not reject"), friendlyErrorMessage(err, "La solicitud no pudo rechazarse.")),
  });
  const cancel = useMutation({
    mutationFn: (request: AdminRequest) => AdminApi.cancelRequest(request.id, comment.trim() || null),
    onSuccess: (request) => {
      toast.info(tr("Solicitud cancelada", "Request cancelled"), requestPublicId(request));
      setSelected(null);
      setComment("");
      setResourceMapping(emptyResourceMapping());
      invalidate();
    },
    onError: (err: any) => toast.error(tr("No se pudo cancelar", "Could not cancel"), friendlyErrorMessage(err, "La solicitud no pudo cancelarse.")),
  });

  return (
    <>
      <PageHeader
        title={tr("Solicitudes", "Requests")}
        subtitle={tr("Aprobaciones de malla, cambios detectados y trazabilidad operativa.", "Mesh approvals, detected changes and operational traceability.")}
        actions={
          <select
            className="input"
            value={status}
            onChange={(event) => setStatus(event.target.value as AdminRequestStatus | "")}
          >
            <option value="pending"><T es={"Pendientes"} en={"Earrings"} /></option>
            <option value=""><T es={"Todas"} en={"All"} /></option>
            <option value="in_progress"><T es={"En proceso"} en={"In progress"} /></option>
            <option value="configured"><T es={"Configuradas"} en={"Configured"} /></option>
            <option value="approved"><T es={"Aprobadas"} en={"Approved"} /></option>
            <option value="rejected"><T es={"Rechazadas"} en={"Rejected"} /></option>
            <option value="cancelled"><T es={"Canceladas"} en={"Canceled"} /></option>
          </select>
        }
      />

      {initialLoading ? (
        <PageLoading
          variant="table"
          title={tr("Cargando solicitudes", "Loading requests")}
          description={tr("Consultando aprobaciones de malla y trazabilidad operativa.", "Consulting mesh approvals and operational traceability.")}
        />
      ) : (
        <div className="card overflow-hidden">
          {requests.isError && (
            <div className="border-b border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-200">
              <T es={"No se pudieron cargar las solicitudes:"} en={"Requests could not be loaded:"} /> {friendlyErrorMessage(requests.error, "Error desconocido.")}
            </div>
          )}
          <table className="min-w-full divide-y divide-line">
            <thead className="bg-bg-hover">
              <tr>
                <th className="table-th"><T es={"Solicitud"} en={"Request"} /></th>
                <th className="table-th"><T es={"Estado"} en={"Status"} /></th>
                <th className="table-th"><T es={"Creada"} en={"Created"} /></th>
                <th className="table-th"><T es={"Entidad"} en={"Entity"} /></th>
                <th className="table-th text-right"><T es={"Detalle"} en={"Detail"} /></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line bg-bg-panel">
              {rows.map((request) => {
                const requestStatus = normalizeStatus(request.status);
                const payload = (request.payload ?? {}) as Record<string, unknown>;
                const scheduleName = asDisplayText(payload.schedule_name, "");
                const logicalDate = payload.logical_date ? String(payload.logical_date) : "";
                const publicId = requestPublicId(request);
                return (
                  <tr key={publicId} className="hover:bg-bg-hover">
                <td className="table-td">
                  <div className="font-medium text-ink-primary">{asDisplayText(request.title, tr("Solicitud de malla", "Mesh request"))}</div>
                  <div className="mt-1 font-mono text-[11px] font-semibold text-brand-300">{publicId}</div>
                  <div className="mt-1 line-clamp-1 text-xs text-ink-secondary">
                    {asDisplayText(request.message, tr("Sin mensaje del usuario.", "No message from the user."))}
                  </div>
                  {(scheduleName || logicalDate) && (
                    <div className="mt-1 text-[11px] text-ink-muted">
                      {scheduleName && <span>{scheduleName}</span>}
                      {scheduleName && logicalDate && <span> · </span>}
                      {logicalDate && <span>{formatDate(logicalDate)}</span>}
                    </div>
                  )}
                </td>
                <td className="table-td">
                  <span className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs font-medium ${statusClass(requestStatus)}`}>
                    <Clock className="h-3.5 w-3.5" />
                    {STATUS_LABELS[requestStatus]}
                  </span>
                </td>
                <td className="table-td text-xs">{formatDate(request.created_at ?? null)}</td>
                <td className="table-td text-xs">{request.entity_type || "schedule"} #{request.entity_id ?? "-"}</td>
                <td className="table-td text-right">
                  <button
                    className="btn-ghost"
                    onClick={() => {
                      setSelected(request);
                      setResourceMapping(mappingFromRequest(request));
                    }}
                    title={tr("Ver solicitud y flujo", "View request and workflow")}
                  >
                    <Eye className="h-4 w-4" />
                  </button>
                </td>
                  </tr>
                );
              })}
              {rows.length === 0 && !requests.isLoading && (
                <tr>
                  <td className="table-td text-sm text-ink-secondary" colSpan={5}>
                    <T es={"No hay solicitudes para este filtro."} en={"There are no requests for this filter."} />
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      <Modal
        open={Boolean(selected)}
        onClose={() => {
          setSelected(null);
          setResourceMapping(emptyResourceMapping());
        }}
        title={tr("Detalle de solicitud", "Request Detail")}
        widthClassName="max-w-5xl"
      >
        {selected && (
          <div className="space-y-4">
            <div>
              <div className="text-sm font-semibold text-ink-primary">{asDisplayText(selected.title, tr("Solicitud de malla", "Mesh request"))}</div>
              <p className="mt-1 text-sm text-ink-secondary">{asDisplayText(selected.message, tr("Sin mensaje del usuario.", "No message from the user."))}</p>
              <div className="mt-3 grid gap-2 text-xs md:grid-cols-4">
                <div className="rounded-md border border-line bg-bg-base px-3 py-2">
                  <div className="font-semibold uppercase tracking-wide text-ink-muted"><T es={"identificación global"} en={"global id"} /></div>
                  <div className="mt-1 break-all font-mono text-[11px] text-brand-300">
                    {requestPublicId(selected)}
                  </div>
                </div>
                <div className="rounded-md border border-line bg-bg-base px-3 py-2">
                  <div className="font-semibold uppercase tracking-wide text-ink-muted"><T es={"Estado"} en={"Status"} /></div>
                  <div className="mt-1 text-ink-primary">{STATUS_LABELS[normalizeStatus(selected.status)]}</div>
                </div>
                <div className="rounded-md border border-line bg-bg-base px-3 py-2">
                  <div className="font-semibold uppercase tracking-wide text-ink-muted"><T es={"Cronograma"} en={"Schedule"} /></div>
                  <div className="mt-1 text-ink-primary">#{selected.schedule_id ?? selected.entity_id ?? "-"}</div>
                </div>
                <div className="rounded-md border border-line bg-bg-base px-3 py-2">
                  <div className="font-semibold uppercase tracking-wide text-ink-muted"><T es={"Creada"} en={"Created"} /></div>
                  <div className="mt-1 text-ink-primary">{formatDate(selected.created_at ?? null)}</div>
                </div>
              </div>
            </div>
            <WorkflowAccessPanel
              request={selected}
              resourceMapping={resourceMapping}
              onResourceMappingChange={setResourceMapping}
            />
            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-ink-muted"><T es={"Cambios detectados"} en={"Detected changes"} /></div>
                <JsonBlock value={selected.detected_changes} />
              </div>
              <div>
                <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-ink-muted"><T es={"Carga útil"} en={"Payload"} /></div>
                <JsonBlock value={selected.payload} />
              </div>
            </div>
            {normalizeStatus(selected.status) === "pending" && (
              <>
                <div>
                  <label className="label"><T es={"Comentario del admin"} en={"admin comment"} /></label>
                  <textarea
                    className="input mt-1 min-h-[90px]"
                    value={comment}
                    onChange={(event) => setComment(event.target.value)}
                    placeholder={tr("Motivo, instrucciones o contexto de aprobación/rechazo", "Reason, instructions, or approval/rejection context")}
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button className="btn-secondary" disabled={cancel.isPending} onClick={() => cancel.mutate(selected)}>
                    <XCircle className="h-4 w-4" />
                    <T es={"Cancelar solicitud"} en={"Cancel request"} />
                  </button>
                  <button className="btn-secondary" disabled={reject.isPending} onClick={() => reject.mutate(selected)}>
                    <XCircle className="h-4 w-4" />
                    <T es={"Rechazar"} en={"Decline"} />
                  </button>
                  <button className="btn-primary" disabled={approve.isPending} onClick={() => approve.mutate(selected)}>
                    <CheckCircle2 className="h-4 w-4" />
                    {selected.request_type === "mesh_configuration"
                      ? "Aprobar y tomar control"
                      : tr("Aprobar y ejecutar", "Approve and execute")}
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </Modal>
    </>
  );
}
