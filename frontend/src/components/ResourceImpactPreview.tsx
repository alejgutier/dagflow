import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";

import { ResourceConfigurationApi } from "../lib/api";
import { useTr } from "../lib/i18n";
import { workflowConfigurationHref } from "../lib/resourceConfiguration";
import type { ResourceKind } from "../lib/types";

export function ResourceImpactPreview({ kind, id }: { kind: ResourceKind; id: number }) {
  const tr = useTr();
  const usage = useQuery({
    queryKey: ["resource-impact", kind, id],
    queryFn: ({ signal }) => ResourceConfigurationApi.usage(kind, id, signal),
    staleTime: 0,
    retry: false,
  });
  const references = usage.data?.usages ?? [];
  const workflows = new Map<number, { href: string; label: string }>();
  const connections = new Map<number, { href: string; label: string }>();
  const workflowReferences = references.filter((row) => row.workflow_id != null).length;
  for (const row of references) {
    const href = workflowConfigurationHref(row);
    if (!href) continue;
    if (row.workflow_id && row.workflow_name && !workflows.has(row.workflow_id)) {
      workflows.set(row.workflow_id, { href, label: row.workflow_name });
    } else if (row.scope === "connection" && row.via_connection_id && row.via_connection_name) {
      connections.set(row.via_connection_id, { href, label: row.via_connection_name });
    }
  }
  const examples = [...workflows.values(), ...connections.values()].slice(0, 5);

  return (
    <section className="space-y-1 rounded-lg border border-amber-500/30 bg-bg-base/60 p-3 text-xs text-ink-secondary"
      aria-label={tr("Impacto del cambio", "Change impact")} aria-live="polite">
      <h3 className="font-semibold text-ink-primary">{tr("Impacto del cambio", "Change impact")}</h3>
      {usage.isLoading ? <p>{tr("Buscando referencias guardadas…", "Looking for saved references…")}</p>
        : usage.isError ? <p>{tr("No se pudo comprobar el impacto.", "Impact could not be checked.")}{" "}
          <button type="button" className="underline" onClick={() => void usage.refetch()}>{tr("Reintentar", "Retry")}</button></p>
          : references.length === 0 ? <p>{tr("Sin referencias guardadas detectadas.", "No saved references found.")}</p>
            : <>
              <p>{[
                workflows.size > 0 && tr(`${workflowReferences} referencias en flujos guardados (${workflows.size})`,
                  `${workflowReferences} references in saved workflows (${workflows.size})`),
                connections.size > 0 && tr(`Conexiones vinculadas (${connections.size})`, `Linked connections (${connections.size})`),
              ].filter(Boolean).join(" · ")}</p>
              <ul className="flex flex-wrap gap-x-3 gap-y-1">
                {examples.map(({ href, label }) => <li key={href}>
                  <Link to={href} target="_blank" rel="noreferrer" className="text-brand-600 underline dark:text-brand-300">{label}</Link>
                </li>)}
              </ul>
            </>}
    </section>
  );
}
