import { useQuery } from "@tanstack/react-query";
import { BookOpen, CheckCircle2, ClipboardCheck, TriangleAlert, XCircle } from "lucide-react";
import { Link } from "react-router-dom";

import { SystemApi } from "../../lib/api";
import { useTr } from "../../lib/i18n";
import { manualHref, type ManualTopic } from "../../lib/manualTopics";

const CHECK_DESTINATIONS: Record<string, { href: string; topic: ManualTopic }> = {
  local_project_mapping: { href: "/projects", topic: "node-python_project" },
  connections: { href: "/connections", topic: "connection-checks" },
  vault: { href: "/secrets", topic: "vault-credentials" },
  storage_paths: { href: "/resources", topic: "resources-cache" },
};

export function ConfigurationChecksPanel() {
  const tr = useTr();
  const diagnostic = useQuery({
    queryKey: ["configuration-checks"],
    queryFn: ({ signal }) => SystemApi.diagnostics({ fresh: true, signal }),
    enabled: false,
    retry: false,
  });
  const checks = diagnostic.data?.checks.flatMap((check) => {
    const destination = Object.prototype.hasOwnProperty.call(CHECK_DESTINATIONS, check.key) ? CHECK_DESTINATIONS[check.key] : undefined;
    return destination ? [{ check, ...destination }] : [];
  }) ?? [];

  return (
    <section className="mb-4 space-y-3 rounded-lg border border-line bg-bg-panel p-4 shadow-card"
      aria-label={tr("Comprobaciones de configuración", "Configuration checks")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-ink-primary">{tr("Comprobaciones de configuración", "Configuration checks")}</h2>
        <button type="button" className="btn-secondary" onClick={() => void diagnostic.refetch()} disabled={diagnostic.isFetching}>
          <ClipboardCheck className="h-4 w-4" aria-hidden="true" />
          {diagnostic.isFetching ? tr("Comprobando…", "Checking…") : tr("Comprobar dependencias", "Check dependencies")}
        </button>
      </div>
      {diagnostic.isError && <p role="alert" className="text-sm text-rose-600 dark:text-rose-300">
        {tr("No se pudieron consultar las comprobaciones. Intenta de nuevo.", "Could not load checks. Try again.")}
      </p>}
      {checks.length > 0 && <ul className="grid gap-2 md:grid-cols-2" aria-live="polite">
        {checks.map(({ check, href, topic }) => {
          const Icon = check.status === "ok" ? CheckCircle2 : check.status === "warning" ? TriangleAlert : XCircle;
          const status = check.status === "ok" ? tr("Correcto", "Passed") : check.status === "warning" ? tr("Revisar", "Review") : tr("Error", "Error");
          return (
            <li key={check.key} className="flex flex-col justify-between gap-2 rounded-md border border-line p-3 text-xs text-ink-secondary">
              <div>
                <p className="flex items-center gap-2 font-semibold text-ink-primary">
                  <Icon className="h-4 w-4 shrink-0" aria-label={status} role="img" />{check.label}
                </p>
                <p className="mt-1 break-words">{check.message}</p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <Link className="text-brand-600 underline dark:text-brand-300" to={href} target="_blank" rel="noreferrer">
                  {tr("Abrir comprobación", "Open check")}
                </Link>
                <Link className="inline-flex items-center gap-1 text-brand-600 underline dark:text-brand-300"
                  to={manualHref(topic)} target="_blank" rel="noreferrer">
                  <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />{tr("Ver en el manual", "See in manual")}
                </Link>
              </div>
            </li>
          );
        })}
      </ul>}
    </section>
  );
}
