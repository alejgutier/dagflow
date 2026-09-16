import { Loader2, ShieldCheck } from "lucide-react";

import type { ModelScoringDiagnostic } from "../../../../lib/types";

type Translate = (es: string, en: string) => string;

interface ModelScoringDiagnosticPanelProps {
  diagnostic?: ModelScoringDiagnostic;
  disabled?: boolean;
  errorMessage?: string | null;
  pending?: boolean;
  tr: Translate;
  onValidate: () => void;
}

export function ModelScoringDiagnosticPanel({
  diagnostic,
  disabled = false,
  errorMessage,
  pending = false,
  tr,
  onValidate,
}: ModelScoringDiagnosticPanelProps) {
  const runtimeScope = diagnostic?.model.runtime?.scope ?? "";
  const installedSklearnVersion =
    diagnostic?.model.runtime?.installed_sklearn_version || diagnostic?.model.current_sklearn_version || "";
  const installedSklearnLabel = installedSklearnVersion || (runtimeScope === "metadata" ? tr("al ejecutar", "on run") : tr("pendiente", "pending"));
  const runtimeLabel =
    runtimeScope === "metadata"
      ? tr("pendiente", "pending")
      : diagnostic?.model.runtime?.isolated
        ? tr("aislado nodo", "node isolated")
        : tr("proceso", "process");
  return (
    <div className="rounded-lg border border-line bg-bg-panel p-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-ink-muted">
            <ShieldCheck className="h-4 w-4 text-brand-600" />
            {tr("Validación productiva", "Production validation")}
          </div>
          <div className="mt-1 text-xs text-ink-secondary">
            {tr(
              "Diagnostica el PKL/artefacto, compara columnas y estima la corrida antes de calificar filas masivas.",
              "Diagnose the artifact, compare features and estimate the run before scoring large datasets.",
            )}
          </div>
        </div>
        <button type="button" className="btn-secondary" disabled={disabled || pending} onClick={onValidate}>
          {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
          {tr("Validar modelo", "Validate model")}
        </button>
      </div>

      {errorMessage && (
        <div className="mt-3 rounded-lg border border-rose-300/70 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-200">
          {errorMessage}
        </div>
      )}

      {diagnostic && (
        <div className="mt-3 space-y-3">
          <div className="grid grid-cols-1 gap-2 md:grid-cols-3 xl:grid-cols-6">
            {[
              {
                label: tr("Estado", "Status"),
                value:
                  diagnostic.status === "ready"
                    ? tr("Listo", "Ready")
                    : diagnostic.status === "warning"
                      ? tr("Con alertas", "With warnings")
                      : tr("Bloqueado", "Blocked"),
                ok: diagnostic.ready,
              },
              {
                label: tr("sklearn artefacto", "artifact sklearn"),
                value: diagnostic.model.detected_sklearn_version || tr("sin pin", "unpinned"),
                ok: diagnostic.model.sklearn_version_match,
              },
              {
                label: tr("sklearn instalado", "installed sklearn"),
                value: installedSklearnLabel,
                ok: Boolean(installedSklearnVersion) || runtimeScope === "metadata",
              },
              {
                label: tr("Variables", "Features"),
                value: String(diagnostic.validation.feature_count),
                ok: diagnostic.validation.feature_count > 0 && !diagnostic.validation.missing_features.length,
              },
              {
                label: "Runtime",
                value: runtimeLabel,
                ok: true,
              },
              {
                label: tr("Ejecución", "Execution"),
                value:
                  diagnostic.validation.scoring_mode === "full"
                    ? tr("Completa", "Full")
                    : diagnostic.validation.estimated_batches == null
                    ? tr("por estimar", "pending")
                    : `${diagnostic.validation.estimated_batches} ${tr("lote(s)", "batch(es)")}`,
                ok: diagnostic.validation.estimated_batches !== 0,
              },
            ].map((item) => (
              <div
                key={item.label}
                className={
                  "rounded-md border px-2.5 py-2 text-xs " +
                  (item.ok
                    ? "border-emerald-300/60 bg-emerald-50 text-emerald-800 dark:border-emerald-500/35 dark:bg-emerald-500/10 dark:text-emerald-200"
                    : "border-amber-300/70 bg-amber-50 text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200")
                }
              >
                <div className="text-[10px] font-bold uppercase tracking-wider opacity-75">{item.label}</div>
                <div className="mt-1 truncate font-mono font-semibold" title={item.value}>
                  {item.value}
                </div>
              </div>
            ))}
          </div>

          {[...diagnostic.issues, ...diagnostic.warnings].length > 0 && (
            <div className="space-y-2">
              {[...diagnostic.issues, ...diagnostic.warnings].map((issue, index) => (
                <div
                  key={`${issue.title}-${index}`}
                  className={
                    "rounded-lg border px-3 py-2 text-xs " +
                    (issue.level === "error"
                      ? "border-rose-300/70 bg-rose-50 text-rose-800 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-200"
                      : "border-amber-300/70 bg-amber-50 text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200")
                  }
                >
                  <div className="font-semibold">{issue.title}</div>
                  <div className="mt-0.5">{issue.detail}</div>
                </div>
              ))}
            </div>
          )}

          {diagnostic.model.feature_columns.length > 0 && (
            <div className="rounded-lg border border-line bg-bg-hover/20 px-3 py-2">
              <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                {tr("Orden esperado por el modelo", "Model expected order")}
              </div>
              <div className="mt-2 flex max-h-24 flex-wrap gap-1.5 overflow-auto">
                {diagnostic.model.feature_columns.map((column, index) => (
                  <span
                    key={`${column}-${index}`}
                    className="rounded-md border border-line bg-bg-input px-2 py-1 font-mono text-[11px] font-semibold text-ink-secondary"
                  >
                    {index + 1}. {column}
                  </span>
                ))}
              </div>
            </div>
          )}

          {diagnostic.model.output_columns && (
            <div className="rounded-lg border border-line bg-bg-hover/20 px-3 py-2">
              <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                {tr("Salidas del scoring", "Scoring outputs")}
              </div>
              <div className="mt-2 flex flex-wrap gap-2 text-xs text-ink-secondary">
                <span className="rounded-md border border-line bg-bg-input px-2 py-1 font-mono font-semibold">
                  prediction → {diagnostic.model.output_columns.prediction || "prediction"}
                </span>
                <span className="rounded-md border border-line bg-bg-input px-2 py-1 font-mono font-semibold">
                  score → {diagnostic.model.output_columns.score || "score"}
                </span>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
