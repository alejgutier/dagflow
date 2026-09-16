import type { Dispatch, SetStateAction } from "react";
import { ChevronDown } from "lucide-react";

import type { NodeFormState } from "../nodeConfig/types";

type Translate = (es: string, en: string) => string;

interface NodeRetrySettingsProps {
  state: NodeFormState;
  setState: Dispatch<SetStateAction<NodeFormState>>;
  showRetries: boolean;
  setShowRetries: Dispatch<SetStateAction<boolean>>;
  retrySummary: string;
  tr: Translate;
}

export function NodeRetrySettings({
  state,
  setState,
  showRetries,
  setShowRetries,
  retrySummary,
  tr,
}: NodeRetrySettingsProps) {
  return (
    <div className="border-t border-line pt-4">
      <button
        type="button"
        className="flex w-full items-center justify-between gap-3 rounded-xl border border-line bg-bg-hover/30 px-3 py-3 text-left transition hover:bg-bg-hover"
        onClick={() => setShowRetries((value) => !value)}
      >
        <span>
          <span className="block text-xs font-semibold uppercase tracking-wider text-ink-muted">
            {tr("Reintentos", "Retries")}
          </span>
          <span className="mt-1 block text-xs text-ink-secondary">
            {retrySummary}
          </span>
        </span>
        <ChevronDown
          className={
            "h-4 w-4 text-ink-muted transition-transform " +
            (showRetries ? "rotate-180" : "")
          }
        />
      </button>
      {showRetries && (
        <div className="mt-3 space-y-3 rounded-xl border border-line bg-bg-panel/60 p-3">
          <p className="text-xs text-ink-secondary">
            {tr(
              "Define cuántas veces se intenta de nuevo el nodo si falla.",
              "Define how many times this node is retried if it fails.",
            )}
          </p>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
            <div>
              <label className="label">{tr("Reintentos", "Retries")}</label>
              <input
                type="number"
                min={0}
                className="input mt-1"
                value={state.max_retries}
                onChange={(event) =>
                  setState({ ...state, max_retries: Math.max(0, Number(event.target.value) || 0) })
                }
              />
            </div>
            <div>
              <label className="label">{tr("Delay inicial (s)", "Initial delay (s)")}</label>
              <input
                type="number"
                min={0}
                className="input mt-1"
                value={state.retry_delay_seconds}
                onChange={(event) =>
                  setState({
                    ...state,
                    retry_delay_seconds: Math.max(0, Number(event.target.value) || 0),
                  })
                }
              />
            </div>
            <div>
              <label className="label">{tr("Espera incremental", "Backoff")}</label>
              <input
                type="number"
                min={1}
                step={0.1}
                className="input mt-1"
                value={state.retry_backoff_multiplier}
                onChange={(event) =>
                  setState({
                    ...state,
                    retry_backoff_multiplier: Math.max(1, Number(event.target.value) || 1),
                  })
                }
              />
            </div>
            <div>
              <label className="label">{tr("Delay máximo (s)", "Max delay (s)")}</label>
              <input
                type="number"
                min={0}
                className="input mt-1"
                value={state.retry_max_delay_seconds}
                onChange={(event) =>
                  setState({
                    ...state,
                    retry_max_delay_seconds: Math.max(0, Number(event.target.value) || 0),
                  })
                }
              />
            </div>
            <div>
              <label className="label">{tr("Variación aleatoria (s)", "Jitter (s)")}</label>
              <input
                type="number"
                min={0}
                className="input mt-1"
                value={state.retry_jitter_seconds}
                onChange={(event) =>
                  setState({
                    ...state,
                    retry_jitter_seconds: Math.max(0, Number(event.target.value) || 0),
                  })
                }
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
