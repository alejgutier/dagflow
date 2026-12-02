import { GitFork, Merge } from "lucide-react";

type Translate = (es: string, en: string) => string;

export function FlowControlConfig({
  config,
  setCfg,
  tr,
}: {
  config: Record<string, unknown>;
  setCfg: (key: string, value: unknown) => void;
  tr: Translate;
}) {
  const mode = String(config.mode ?? "join") === "split" ? "split" : "join";
  const branchCount = Math.max(2, Math.min(5, Math.trunc(Number(config.branch_count ?? 2) || 2)));
  const completionPolicy = String(config.completion_policy ?? "all_success") === "all_done" ? "all_done" : "all_success";

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-line bg-bg-panel p-4">
        <div className="flex items-start gap-3">
          <div className="rounded-lg border border-rose-300/40 bg-rose-500/10 p-2 text-rose-600 dark:text-rose-200">
            {mode === "join" ? <Merge className="h-5 w-5" /> : <GitFork className="h-5 w-5" />}
          </div>
          <div>
            <div className="text-sm font-semibold text-ink-primary">
              {mode === "join" ? tr("Barrera de convergencia", "Convergence barrier") : tr("Apertura paralela", "Parallel fan-out")}
            </div>
            <p className="mt-1 text-xs leading-5 text-ink-secondary">
              {mode === "join"
                ? tr(
                    "Espera entre 2 y 5 líneas conectadas y libera una única continuación.",
                    "Waits for 2 to 5 connected lines and releases one continuation.",
                  )
                : tr(
                    "Recibe una línea y habilita entre 2 y 5 salidas que se ejecutan de forma independiente.",
                    "Receives one line and enables 2 to 5 outputs that run independently.",
                  )}
            </p>
          </div>
        </div>
      </div>

      <div>
        <label className="label">{tr("Operación", "Operation")}</label>
        <div className="mt-2 grid grid-cols-2 gap-2">
          {([
            ["join", tr("Unir líneas", "Join lines")],
            ["split", tr("Dividir línea", "Split line")],
          ] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={`rounded-lg border px-3 py-3 text-sm font-semibold transition ${
                mode === value
                  ? "border-brand-400/60 bg-brand-500/10 text-brand-700 dark:text-brand-100"
                  : "border-line bg-bg-input text-ink-secondary hover:bg-bg-hover"
              }`}
              onClick={() => setCfg("mode", value)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div>
        <label className="label">{mode === "join" ? tr("Entradas", "Inputs") : tr("Salidas", "Outputs")}</label>
        <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[2, 3, 4, 5].map((count) => (
            <button
              key={count}
              type="button"
              className={`rounded-lg border px-3 py-3 font-mono text-sm font-bold transition ${
                branchCount === count
                  ? "border-brand-400/60 bg-brand-500/10 text-brand-700 dark:text-brand-100"
                  : "border-line bg-bg-input text-ink-secondary hover:bg-bg-hover"
              }`}
              onClick={() => setCfg("branch_count", count)}
            >
              {count} {mode === "join" ? tr("líneas", "lines") : tr("ramas", "branches")}
            </button>
          ))}
        </div>
      </div>

      {mode === "join" && (
        <div>
          <label className="label">{tr("Política de convergencia", "Join policy")}</label>
          <select className="input mt-1" value={completionPolicy} onChange={(event) => setCfg("completion_policy", event.target.value)}>
            <option value="all_success">{tr("Todas deben terminar correctamente", "All lines must succeed")}</option>
            <option value="all_done">{tr("Continuar cuando todas terminen", "Continue when all lines finish")}</option>
          </select>
          <div className="helper">
            {tr(
              "Con “todas correctamente”, una rama fallida impide la continuación. “Todas terminen” funciona como finally.",
              "With “all succeed”, a failed branch blocks continuation. “All finish” behaves like finally.",
            )}
          </div>
        </div>
      )}
    </div>
  );
}
