import { useEffect, useState } from "react";
import { RotateCcw, ShieldCheck } from "lucide-react";

import type { WorkflowRecoveryPolicy } from "../lib/types";
import { Modal } from "./Modal";

type RecoveryDelayUnit = "seconds" | "minutes" | "hours" | "days";

const MAX_RECOVERY_ATTEMPTS = 50;
const MAX_INITIAL_DELAY_SECONDS = 30 * 24 * 60 * 60;
const MAX_RECOVERY_WINDOW_SECONDS = 10 * 365 * 24 * 60 * 60;
const RECOVERY_DELAY_UNIT_SECONDS: Record<RecoveryDelayUnit, number> = {
  seconds: 1,
  minutes: 60,
  hours: 60 * 60,
  days: 24 * 60 * 60,
};

function delayInputParts(seconds: number): { amount: string; unit: RecoveryDelayUnit } {
  const safeSeconds = Math.max(0, Math.round(Number(seconds) || 0));
  if (safeSeconds >= RECOVERY_DELAY_UNIT_SECONDS.days) {
    return {
      amount: String(Number((safeSeconds / RECOVERY_DELAY_UNIT_SECONDS.days).toFixed(4))),
      unit: "days",
    };
  }
  if (safeSeconds >= RECOVERY_DELAY_UNIT_SECONDS.hours) {
    return {
      amount: String(Number((safeSeconds / RECOVERY_DELAY_UNIT_SECONDS.hours).toFixed(4))),
      unit: "hours",
    };
  }
  if (safeSeconds >= RECOVERY_DELAY_UNIT_SECONDS.minutes) {
    return {
      amount: String(Number((safeSeconds / RECOVERY_DELAY_UNIT_SECONDS.minutes).toFixed(4))),
      unit: "minutes",
    };
  }
  return { amount: String(safeSeconds), unit: "seconds" };
}

function recoveryWindowSeconds(
  policy: WorkflowRecoveryPolicy,
  attempts: number,
  initialDelaySeconds: number,
): number {
  const maxDelaySeconds = Math.max(initialDelaySeconds, Number(policy.max_delay_seconds) || 0);
  const multiplier = Math.max(1, Number(policy.backoff_multiplier) || 1);
  const jitterSeconds = Math.max(0, Number(policy.jitter_seconds) || 0);
  let scheduledSeconds = 0;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const progressiveDelay = initialDelaySeconds * (multiplier ** attempt);
    const boundedDelay = maxDelaySeconds > 0
      ? Math.min(progressiveDelay, maxDelaySeconds)
      : progressiveDelay;
    scheduledSeconds += boundedDelay + jitterSeconds;
  }
  const required = Math.ceil(scheduledSeconds + attempts * 60 * 60);
  return Math.min(MAX_RECOVERY_WINDOW_SECONDS, Math.max(60, required));
}

export const DEFAULT_RECOVERY_POLICY: WorkflowRecoveryPolicy = {
  contract: "dagflow.workflow_recovery_policy.v1",
  enabled: false,
  mode: "exact_retry",
  max_recovery_attempts: 3,
  initial_delay_seconds: 60,
  backoff_multiplier: 3,
  max_delay_seconds: 900,
  jitter_seconds: 30,
  max_recovery_window_seconds: 3600,
  allow_unknown_nodes: false,
  retry_unknown_failures: false,
  overlap_policy: "queue_new_runs",
  side_effect_policy: "block_if_uncertain",
};

interface RecoveryPolicyModalProps {
  open: boolean;
  policy?: WorkflowRecoveryPolicy;
  loading?: boolean;
  saving?: boolean;
  onClose: () => void;
  onSave: (policy: WorkflowRecoveryPolicy) => void;
  tr: (es: string, en: string) => string;
}

export function RecoveryPolicyModal({
  open,
  policy,
  loading = false,
  saving = false,
  onClose,
  onSave,
  tr,
}: RecoveryPolicyModalProps) {
  const [draft, setDraft] = useState<WorkflowRecoveryPolicy>(policy ?? DEFAULT_RECOVERY_POLICY);
  const initialDelay = delayInputParts((policy ?? DEFAULT_RECOVERY_POLICY).initial_delay_seconds);
  const [attemptsInput, setAttemptsInput] = useState(String((policy ?? DEFAULT_RECOVERY_POLICY).max_recovery_attempts));
  const [delayAmountInput, setDelayAmountInput] = useState(initialDelay.amount);
  const [delayUnit, setDelayUnit] = useState<RecoveryDelayUnit>(initialDelay.unit);

  useEffect(() => {
    if (!open) return;
    const nextPolicy = policy ?? DEFAULT_RECOVERY_POLICY;
    const nextDelay = delayInputParts(nextPolicy.initial_delay_seconds);
    setDraft(nextPolicy);
    setAttemptsInput(String(nextPolicy.max_recovery_attempts));
    setDelayAmountInput(nextDelay.amount);
    setDelayUnit(nextDelay.unit);
  }, [open, policy]);

  const attempts = Number(attemptsInput);
  const delayAmount = Number(delayAmountInput);
  const initialDelaySeconds = Math.round(delayAmount * RECOVERY_DELAY_UNIT_SECONDS[delayUnit]);
  const attemptsValid =
    Number.isInteger(attempts) &&
    attempts >= 1 &&
    attempts <= MAX_RECOVERY_ATTEMPTS;
  const delayValid =
    delayAmountInput.trim().length > 0 &&
    Number.isFinite(delayAmount) &&
    delayAmount >= 0 &&
    Number.isFinite(initialDelaySeconds) &&
    initialDelaySeconds <= MAX_INITIAL_DELAY_SECONDS;
  const savePolicy = () => {
    if (!draft.enabled) {
      onSave(draft);
      return;
    }
    if (!attemptsValid || !delayValid) return;
    const maxDelaySeconds = Math.max(draft.max_delay_seconds, initialDelaySeconds);
    const schedulePolicy: WorkflowRecoveryPolicy = {
      ...draft,
      max_recovery_attempts: attempts,
      initial_delay_seconds: initialDelaySeconds,
      max_delay_seconds: maxDelaySeconds,
    };
    onSave({
      ...schedulePolicy,
      max_recovery_window_seconds: Math.max(
        draft.max_recovery_window_seconds,
        recoveryWindowSeconds(schedulePolicy, attempts, initialDelaySeconds),
      ),
    });
  };

  return (
    <Modal
      open={open}
      onClose={() => !saving && onClose()}
      title={tr("Recuperación automática", "Automatic recovery")}
      widthClassName="max-w-lg"
      closeOnBackdrop={!saving}
      closeOnEscape={!saving}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>
            {tr("Cancelar", "Cancel")}
          </button>
          <button
            type="button"
            className="btn-primary"
            onClick={savePolicy}
            disabled={saving || loading || (draft.enabled && (!attemptsValid || !delayValid))}
          >
            {saving ? tr("Guardando...", "Saving...") : tr("Guardar", "Save")}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <label className="flex cursor-pointer items-start justify-between gap-4 rounded-xl border border-line bg-bg-base/60 p-4">
          <div>
            <div className="flex items-center gap-2 font-semibold text-ink-primary">
              <RotateCcw className="h-4 w-4 text-brand-400" />
              {tr("Recuperar el flujo si falla", "Recover the workflow if it fails")}
            </div>
            <div className="mt-1 text-xs leading-relaxed text-ink-secondary">
              {tr(
                "Dagflow continúa desde el fallo y nunca repite los nodos que ya terminaron bien.",
                "Dagflow continues from the failure and never repeats nodes that already finished successfully.",
              )}
            </div>
          </div>
          <input
            type="checkbox"
            className="mt-1 h-4 w-4"
            aria-label={tr("Recuperar el flujo si falla", "Recover the workflow if it fails")}
            checked={draft.enabled}
            onChange={(event) => setDraft((current) => ({ ...current, enabled: event.target.checked }))}
          />
        </label>

        {draft.enabled && (
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block rounded-lg border border-line p-3">
              <span className="text-xs font-semibold text-ink-primary">
                {tr("Máximo de reintentos", "Maximum retries")}
              </span>
              <input
                type="number"
                className="input mt-2"
                min={1}
                max={MAX_RECOVERY_ATTEMPTS}
                step={1}
                inputMode="numeric"
                value={attemptsInput}
                onChange={(event) => setAttemptsInput(event.target.value)}
                aria-invalid={!attemptsValid}
              />
              <span className={`mt-1.5 block text-[11px] ${attemptsValid ? "text-ink-muted" : "text-rose-500"}`}>
                {attemptsValid
                  ? tr("3 por defecto. Puedes elegir entre 1 y 50.", "Default is 3. Choose between 1 and 50.")
                  : tr("Escribe un número entero entre 1 y 50.", "Enter a whole number between 1 and 50.")}
              </span>
            </label>

            <div className="rounded-lg border border-line p-3">
              <span className="text-xs font-semibold text-ink-primary">
                {tr("Esperar antes del primer reintento", "Wait before first retry")}
              </span>
              <div className="mt-2 grid grid-cols-[minmax(0,1fr)_7.5rem] gap-2">
                <input
                  type="number"
                  className="input"
                  min={0}
                  step="any"
                  inputMode="decimal"
                  value={delayAmountInput}
                  onChange={(event) => setDelayAmountInput(event.target.value)}
                  aria-label={tr("Cantidad de espera", "Wait amount")}
                  aria-invalid={!delayValid}
                />
                <select
                  className="input"
                  value={delayUnit}
                  onChange={(event) => setDelayUnit(event.target.value as RecoveryDelayUnit)}
                  aria-label={tr("Unidad de espera", "Wait unit")}
                >
                  <option value="seconds">{tr("Segundos", "Seconds")}</option>
                  <option value="minutes">{tr("Minutos", "Minutes")}</option>
                  <option value="hours">{tr("Horas", "Hours")}</option>
                  <option value="days">{tr("Días", "Days")}</option>
                </select>
              </div>
              <span className={`mt-1.5 block text-[11px] ${delayValid ? "text-ink-muted" : "text-rose-500"}`}>
                {delayValid
                  ? tr("Usa 0 para reintentar inmediatamente. Máximo: 30 días.", "Use 0 to retry immediately. Maximum: 30 days.")
                  : tr("La espera debe estar entre 0 segundos y 30 días.", "The wait must be between 0 seconds and 30 days.")}
              </span>
            </div>
          </div>
        )}

        {draft.enabled && (
          <details className="rounded-lg border border-line bg-bg-base/40 px-3 py-2.5">
            <summary className="cursor-pointer text-xs font-semibold text-ink-secondary">
              {tr("Más opciones", "More options")}
            </summary>
            <div className="mt-3 space-y-3 border-t border-line pt-3">
              <label className="flex items-start gap-2 text-sm text-ink-secondary">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={draft.retry_unknown_failures}
                  onChange={(event) => setDraft((current) => ({
                    ...current,
                    retry_unknown_failures: event.target.checked,
                  }))}
                />
                {tr(
                  "Reintentar también cuando la causa no sea clara.",
                  "Also retry when the cause is unclear.",
                )}
              </label>
            </div>
          </details>
        )}

        <div className="flex items-start gap-2 rounded-lg border border-emerald-500/25 bg-emerald-500/10 p-3 text-xs text-ink-secondary">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
          <span>
            {tr(
              "Dagflow detiene cualquier recuperación que pueda duplicar efectos externos o reutilizar resultados incompletos.",
              "Dagflow stops any recovery that could duplicate external effects or reuse incomplete results.",
            )}
            {" "}
            {tr(
              "Los proyectos Python solo continúan cuando sus minioperaciones tienen checkpoints verificables.",
              "Python projects continue only when their internal operations have verifiable checkpoints.",
            )}
          </span>
        </div>
      </div>
    </Modal>
  );
}
