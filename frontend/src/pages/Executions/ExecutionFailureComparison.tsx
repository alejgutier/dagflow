import { Link } from "react-router-dom";
import { StatusBadge } from "../../components/StatusBadge";
import { formatDate, formatDuration } from "../../lib/format";
import { useLanguage, useTr } from "../../lib/i18n";
import type { Execution, PreviousSuccessfulExecution } from "../../lib/types";

export function ExecutionFailureComparison({ execution, baseline, failedNodes }: {
  execution: Execution;
  baseline: PreviousSuccessfulExecution | null;
  failedNodes: { node_key: string; node_name: string }[];
}) {
  const { language } = useLanguage();
  const tr = useTr();
  return (
    <section className="mt-4 border-t border-line pt-3" aria-labelledby="previous-success-heading">
      <h3 id="previous-success-heading" className="text-sm font-semibold">{tr("Comparar con la última corrida exitosa", "Compare with the last successful run")}</h3>
      {baseline ? (
        <>
          <p className="mt-1 text-xs text-ink-secondary">
            {baseline.same_schedule ? tr("Referencia de esta rutina", "Reference from this schedule")
              : tr("Referencia del mismo flujo", "Reference from the same workflow")}
          </p>
          <dl className="mt-2 grid gap-2 sm:grid-cols-2">
            <div className="rounded-md border border-line p-2">
              <dt className="text-xs text-ink-secondary">{tr("Corrida fallida", "Failed run")}</dt>
              <dd className="mt-1 text-sm">#{execution.id} · {formatDate(execution.started_at ?? execution.created_at, language)} · {execution.finished_at ? formatDuration(execution.started_at, execution.finished_at) : "—"}</dd>
            </div>
            <div className="rounded-md border border-line p-2">
              <dt className="text-xs text-ink-secondary">{tr("Última exitosa", "Last successful run")}</dt>
              <dd className="mt-1 text-sm">
                <Link to={`/executions/${baseline.execution_id}`} className="font-semibold text-brand-500 hover:underline">
                  {tr("Ver ejecución", "View execution")} #{baseline.execution_id}
                </Link>
                {" · "}{formatDate(baseline.started_at ?? baseline.created_at, language)}
                {" · "}{baseline.finished_at ? formatDuration(baseline.started_at, baseline.finished_at) : "—"}
              </dd>
            </div>
          </dl>
          {failedNodes.length > 0 && (
            <ul className="mt-3 space-y-2 text-sm">
              {failedNodes.map((failure) => {
                const previous = baseline.nodes[failure.node_key];
                return (
                  <li key={failure.node_key} className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{failure.node_name}</span>
                    {previous ? <>
                      <StatusBadge status={previous.status} compact />
                      {previous.finished_at && <span className="text-xs text-ink-secondary">{formatDuration(previous.started_at, previous.finished_at)}</span>}
                    </> : <span className="text-xs text-ink-secondary">{tr("Sin registro del nodo en la corrida exitosa", "No record of this node in the successful run")}</span>}
                  </li>
                );
              })}
            </ul>
          )}
        </>
      ) : <p className="mt-1 text-sm text-ink-secondary">{tr("No hay una corrida exitosa anterior registrada para este flujo.", "There is no earlier successful run for this workflow.")}</p>}
    </section>
  );
}
