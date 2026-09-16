import { GitBranch } from "lucide-react";

type Translate = (es: string, en: string) => string;

interface BranchConfigProps {
  expression: string;
  setCfg: (key: string, value: unknown) => void;
  tr: Translate;
}

export function BranchConfig({ expression, setCfg, tr }: BranchConfigProps) {
  const examples = [
    '{{ xcom.read_csv.rows }} > 0',
    'run_config["country"] == "CO"',
    "{{ xcom.quality.failed }} == 0",
  ];
  const hasExpression = expression.trim().length > 0;

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-line bg-bg-panel p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="rounded-lg border border-rose-300/40 bg-rose-500/10 p-2 text-rose-600 dark:text-rose-200">
              <GitBranch className="h-5 w-5" />
            </div>
            <div>
              <div className="text-sm font-semibold text-ink-primary">
                {tr("Decisión del flujo", "Workflow decision")}
              </div>
              <p className="mt-1 text-xs text-ink-secondary">
                {tr(
                  "Evalúa una expresión segura y enruta el flujo por TRUE o FALSE.",
                  "Evaluates a safe expression and routes the workflow through TRUE or FALSE.",
                )}
              </p>
            </div>
          </div>
          <span
            className={
              "rounded-md border px-2 py-1 text-xs font-semibold " +
              (hasExpression
                ? "border-emerald-300/70 bg-emerald-50 text-emerald-800 dark:border-emerald-500/35 dark:bg-emerald-500/10 dark:text-emerald-200"
                : "border-amber-300/70 bg-amber-50 text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200")
            }
          >
            {hasExpression ? tr("Condición lista", "Condition ready") : tr("Falta condición", "Condition missing")}
          </span>
        </div>
        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
          <div className="rounded-lg border border-emerald-300/70 bg-emerald-50 p-3 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-100">
            <div className="text-xs font-bold uppercase tracking-wider">TRUE</div>
            <div className="mt-1 text-sm font-semibold">{tr("Ruta OK", "OK route")}</div>
            <div className="mt-1 text-xs opacity-80">
              {tr("Sigue por conexiones on success.", "Follows on success connections.")}
            </div>
          </div>
          <div className="rounded-lg border border-amber-300/70 bg-amber-50 p-3 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100">
            <div className="text-xs font-bold uppercase tracking-wider">FALSE</div>
            <div className="mt-1 text-sm font-semibold">{tr("Ruta alternativa", "Alternative route")}</div>
            <div className="mt-1 text-xs opacity-80">
              {tr("Sigue por on failure sin fallar el flujo.", "Follows on failure without failing the workflow.")}
            </div>
          </div>
        </div>
      </div>
      <div>
        <label className="label">{tr("Expresión booleana", "Boolean expression")}</label>
        <textarea
          className="input-mono mt-1 min-h-[120px]"
          value={expression}
          onChange={(event) => setCfg("expression", event.target.value)}
          placeholder='{{ xcom.n_extract.rows }} > 0 and run_config["country"] == "CO"'
        />
      </div>
      <div className="rounded-xl border border-line bg-bg-hover/20 p-3">
        <div className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
          {tr("Ejemplos rápidos", "Quick examples")}
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          {examples.map((example) => (
            <button
              key={example}
              type="button"
              className="rounded-md border border-line bg-bg-input px-2 py-1 font-mono text-[11px] text-ink-secondary transition hover:bg-bg-hover hover:text-ink-primary"
              onClick={() => setCfg("expression", example)}
            >
              {example}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
