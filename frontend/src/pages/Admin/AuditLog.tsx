import { T, useTr } from "../../lib/i18n";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Activity, Filter, RefreshCw } from "lucide-react";

import { EmptyState } from "../../components/EmptyState";
import { PageLoading } from "../../components/PageLoading";
import { PageHeader } from "../../components/PageHeader";
import { AdminApi } from "../../lib/api";
import { formatDate } from "../../lib/format";
import { isTunneledAccess, pollInterval } from "../../lib/networkProfile";

const ENTITY_OPTIONS = [
  "auth",
  "projects",
  "workflows",
  "workflow-triggers",
  "schedules",
  "executions",
  "integration-connections",
  "admin",
];

function statusClass(status: number | null) {
  if (!status) return "bg-bg-hover text-ink-secondary";
  if (status >= 500) return "bg-rose-500/10 text-rose-700 dark:text-rose-300";
  if (status >= 400) return "bg-amber-500/10 text-amber-700 dark:text-amber-300";
  return "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
}

export function AuditLogAdmin() {
  const tr = useTr();
  const tunneledAccess = isTunneledAccess();
  const [entityType, setEntityType] = useState("");
  const [statusCode, setStatusCode] = useState("");

  const params = useMemo(
    () => ({
      limit: 250,
      entity_type: entityType || undefined,
      status_code: statusCode ? Number(statusCode) : undefined,
    }),
    [entityType, statusCode],
  );

  const audit = useQuery({
    queryKey: ["admin-audit", params],
    queryFn: () => AdminApi.audit(params),
    refetchInterval: tunneledAccess ? false : pollInterval(20_000, 60_000),
    staleTime: tunneledAccess ? 5 * 60_000 : 30_000,
  });
  const initialLoading = audit.isLoading && !audit.data;

  return (
    <>
      <PageHeader
        title={tr("Auditoría", "Audit")}
        subtitle={tr("Registro central de cambios, ejecuciones manuales y administración.", "Central change logging, manual executions and administration.")}
        actions={
          <button className="btn-secondary" onClick={() => audit.refetch()}>
            <RefreshCw className="h-4 w-4" />
            <T es={"Actualizar"} en={"Refresh"} />
          </button>
        }
      />

      <div className="mb-4 flex flex-wrap items-end gap-3 rounded-lg border border-line bg-bg-panel p-3">
        <div className="flex items-center gap-2 text-sm font-medium text-ink-primary">
          <Filter className="h-4 w-4 text-brand-400" />
          <T es={"Filtros"} en={"Filters"} />
        </div>
        <div>
          <label className="label"><T es={"Entidad"} en={"Entity"} /></label>
          <select
            className="input mt-1 min-w-[220px]"
            value={entityType}
            onChange={(event) => setEntityType(event.target.value)}
          >
            <option value=""><T es={"Todas"} en={"All"} /></option>
            {ENTITY_OPTIONS.map((entity) => (
              <option key={entity} value={entity}>
                {entity}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label"><T es={"Estado"} en={"Status"} /></label>
          <select
            className="input mt-1 min-w-[160px]"
            value={statusCode}
            onChange={(event) => setStatusCode(event.target.value)}
          >
            <option value=""><T es={"Todos"} en={"All"} /></option>
            <option value="200">200</option>
            <option value="201">201</option>
            <option value="204">204</option>
            <option value="400">400</option>
            <option value="401">401</option>
            <option value="403">403</option>
            <option value="404">404</option>
            <option value="500">500</option>
          </select>
        </div>
      </div>

      {initialLoading ? (
        <PageLoading
          variant="table"
          title={tr("Cargando auditoría", "Loading audit")}
          description={tr("Consultando eventos, acciones y trazabilidad reciente.", "Consulting events, actions and recent traceability.")}
        />
      ) : (audit.data ?? []).length === 0 ? (
        <EmptyState
          title={tr("Sin eventos de auditoría", "No audit events")}
          description={tr("Los cambios de API aparecerán aquí cuando ocurran.", "API changes will appear here when they occur.")}
        />
      ) : (
        <div className="card overflow-hidden">
          <table className="min-w-full divide-y divide-line">
            <thead className="bg-bg-hover">
              <tr>
                <th className="table-th"><T es={"Fecha"} en={"Date"} /></th>
                <th className="table-th"><T es={"Usuario"} en={"User"} /></th>
                <th className="table-th"><T es={"Acción"} en={"Action"} /></th>
                <th className="table-th"><T es={"Entidad"} en={"Entity"} /></th>
                <th className="table-th"><T es={"Estado"} en={"Status"} /></th>
                <th className="table-th">IP</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line bg-bg-panel">
              {audit.data!.map((log) => (
                <tr key={log.id} className="hover:bg-bg-hover">
                  <td className="table-td whitespace-nowrap text-xs text-ink-secondary">
                    {formatDate(log.created_at)}
                  </td>
                  <td className="table-td">
                    <div className="font-medium text-ink-primary">
                      {log.actor_username ? `@${log.actor_username}` : tr("Sistema / anónimo", "System / anonymous")}
                    </div>
                    {log.actor_user_id && (
                      <div className="font-mono text-xs text-ink-muted">
                        <T es={"usuario #"} en={"user #"} />{log.actor_user_id}
                      </div>
                    )}
                  </td>
                  <td className="table-td">
                    <div className="flex items-center gap-2 font-mono text-xs text-ink-primary">
                      <Activity className="h-3.5 w-3.5 text-brand-400" />
                      {log.action}
                    </div>
                  </td>
                  <td className="table-td">
                    <div className="font-mono text-xs text-ink-primary">{log.entity_type}</div>
                    {log.entity_id && (
                      <div className="font-mono text-[11px] text-ink-muted">
                        #{log.entity_id}
                      </div>
                    )}
                  </td>
                  <td className="table-td">
                    <span
                      className={`inline-flex items-center rounded px-2 py-0.5 text-xs font-medium ${statusClass(log.status_code)}`}
                    >
                      {log.status_code ?? "n/a"}
                    </span>
                  </td>
                  <td className="table-td font-mono text-xs text-ink-secondary">
                    {log.ip_address ?? "-"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
