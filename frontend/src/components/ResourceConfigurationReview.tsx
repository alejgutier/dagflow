import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, BookOpen, CheckCircle2, ClipboardCheck, XCircle } from "lucide-react";
import { Link } from "react-router-dom";

import { IntegrationConnectionsApi, ResourceConfigurationApi } from "../lib/api";
import { friendlyErrorMessage } from "../lib/errors";
import { useTr } from "../lib/i18n";
import { manualHref, type ManualTopic } from "../lib/manualTopics";
import { focusConfigurationField, workflowConfigurationHref } from "../lib/resourceConfiguration";
import type { ResourceKind } from "../lib/types";

type Props = { kind: ResourceKind; id: number; testConnection?: boolean; onLinkClick?: () => void };

function reviewTopic(kind: ResourceKind, field?: string): ManualTopic {
  if (kind === "project") return "node-python_project";
  if (kind === "variable") return "global-variable-checks";
  if (kind === "secret") return "vault-credentials";
  if (field === "dsn") return "odbc-connection";
  if (field === "client_secret_secret_id" || field === "default_mailbox") return "graph-connection";
  return "connection-checks";
}

export function ResourceConfigurationPanel({ kind, id, testConnection, onLinkClick, onField }: Props & {
  onField?: (field: string) => void;
}) {
  const tr = useTr();
  const qc = useQueryClient();
  const queryKey = ["resource-configuration", kind, id];
  const inspection = useQuery({
    queryKey,
    queryFn: ({ signal }) => ResourceConfigurationApi.inspect(kind, id, signal),
    staleTime: 0,
    retry: false,
  });
  const health = useMutation({
    mutationFn: () => IntegrationConnectionsApi.test(id),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["integration-connections"] });
      void qc.invalidateQueries({ queryKey });
    },
  });
  const workflows = new Set(inspection.data?.usages.flatMap((usage) => usage.workflow_id ? [usage.workflow_id] : []));

  return (
    <div className="space-y-4">
      {testConnection && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn-secondary" disabled={health.isPending} onClick={() => health.mutate()}>
            {health.isPending ? tr("Probando…", "Testing…") : tr("Probar conexión guardada", "Test saved connection")}
          </button>
          {health.data && (
            <p role="status" className={`text-sm ${health.data.ok ? "text-ink-secondary" : "text-rose-600 dark:text-rose-300"}`}>
              {health.data.ok ? tr("Conexión verificada", "Connection verified") : tr("Falló la prueba de conexión", "Connection test failed")}
              {" · "}{health.data.message}
            </p>
          )}
          {health.isError && <p role="alert" className="text-sm text-rose-600 dark:text-rose-300">
            {friendlyErrorMessage(health.error, tr("No se pudo probar la conexión.", "The connection could not be tested."))}
          </p>}
        </div>
      )}
      {inspection.isLoading && <p role="status" className="text-sm text-ink-secondary">{tr("Revisando configuración y usos…", "Checking configuration and usage…")}</p>}
      {inspection.isError && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-rose-600 dark:text-rose-300">
          {friendlyErrorMessage(inspection.error, tr("No se pudo consultar la configuración.", "Configuration could not be loaded."))}
          <button type="button" className="btn-secondary" onClick={() => void inspection.refetch()}>{tr("Reintentar", "Retry")}</button>
        </div>
      )}
      {inspection.data && (
        <>
          <div className="flex justify-end">
            <button type="button" className="btn-ghost" disabled={inspection.isFetching} onClick={() => void inspection.refetch()}>
              {tr("Volver a comprobar", "Check again")}
            </button>
          </div>
          <ul className="space-y-2">
            {inspection.data.checks.map((check, index) => {
              const Icon = check.status === "ok" ? CheckCircle2 : check.status === "warning" ? AlertTriangle : XCircle;
              const tone = check.status === "ok" ? "text-emerald-600 dark:text-emerald-300"
                : check.status === "warning" ? "text-amber-700 dark:text-amber-300" : "text-rose-600 dark:text-rose-300";
              return (
                <li key={index} className="flex items-start gap-2 rounded border border-line p-2 text-xs">
                  <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${tone}`} aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <span className="font-semibold text-ink-primary">{check.label}</span>
                    <p className="break-words text-ink-secondary">{check.detail}</p>
                    {check.action && <p className="mt-1 text-ink-secondary">{check.action}</p>}
                  </div>
                  {check.status !== "ok" && <div className="ml-auto flex flex-wrap justify-end gap-1">
                    {onField && check.field !== "health" && (
                      <button className="btn-ghost shrink-0" type="button" onClick={() => onField(check.field)}>{tr("Ir al campo", "Go to field")}</button>
                    )}
                    {check.related_secret_id && <Link className="btn-ghost" target="_blank" rel="noreferrer"
                      to={`/secrets?secret=${check.related_secret_id}`}>
                      {tr("Abrir secreto en Bóveda", "Open secret in Vault")}
                    </Link>}
                    <Link className="btn-ghost" target="_blank" rel="noreferrer" to={manualHref(reviewTopic(kind, check.field))}
                      aria-label={tr(`Ayuda para ${check.label}`, `Help for ${check.label}`)}>
                      <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />{tr("Ayuda", "Help")}
                    </Link>
                  </div>}
                </li>
              );
            })}
          </ul>
          <section aria-label={tr("Mapa de uso", "Usage map")}>
            <h3 className="font-semibold text-ink-primary">{tr("Mapa de uso", "Usage map")}</h3>
            <p className="mt-1 text-xs text-ink-secondary">
              {inspection.data.usages.length === 0
                ? tr("Sin referencias detectadas en la configuración guardada.", "No references found in saved configuration.")
                : tr(`${workflows.size} flujos · ${inspection.data.usages.length} referencias guardadas`, `${workflows.size} workflows · ${inspection.data.usages.length} saved references`)}
            </p>
            <ul className="mt-2 max-h-72 space-y-1.5 overflow-y-auto">
              {inspection.data.usages.map((usage, index) => {
                const href = workflowConfigurationHref(usage);
                const title = usage.workflow_name ?? usage.via_connection_name ?? usage.field;
                return (
                  <li key={index} className="rounded border border-line px-2 py-1.5 text-sm">
                    {href ? <Link to={href} target={onField ? "_blank" : undefined} rel={onField ? "noreferrer" : undefined} onClick={onLinkClick} className="font-semibold text-brand-600 hover:underline dark:text-brand-300">{title}</Link> : title}
                    <p className="break-words text-xs text-ink-secondary">
                      {[usage.schedule_name, usage.node_name, usage.field,
                        usage.version_number ? tr(`versión ${usage.version_number}`, `version ${usage.version_number}`) : null,
                        usage.scope !== "connection" && usage.via_connection_name ? tr(`vía ${usage.via_connection_name}`, `via ${usage.via_connection_name}`) : null,
                      ].filter(Boolean).join(" · ")}
                    </p>
                  </li>
                );
              })}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}

export function ResourceConfigurationReview(props: Props) {
  const tr = useTr();
  const ref = useRef<HTMLElement>(null);
  const [visible, setVisible] = useState(false);
  const focus = (field: string) => {
    const form = ref.current?.closest("form");
    if (form) focusConfigurationField(form, field);
  };
  return (
    <section ref={ref} className="rounded-lg border border-line bg-bg-base/50 p-3">
      <button type="button" className="btn-secondary" aria-expanded={visible} onClick={() => setVisible((open) => !open)}>
        <ClipboardCheck className="h-4 w-4" />
        {tr("Comprobar configuración y ver usos", "Check configuration and view usage")}
      </button>
      {visible && (
        <div className="mt-3 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-secondary">
            <p>{tr("Comprobación de la configuración guardada.", "Checks use the saved configuration.")}</p>
            <Link className="text-brand-600 underline dark:text-brand-300" target="_blank" rel="noreferrer" to={manualHref(reviewTopic(props.kind))}>
              {tr("Ver guía de configuración", "See configuration guide")}
            </Link>
          </div>
          <ResourceConfigurationPanel {...props} onField={focus} />
        </div>
      )}
    </section>
  );
}
