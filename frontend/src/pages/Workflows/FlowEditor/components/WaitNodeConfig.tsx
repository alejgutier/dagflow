import { Clock } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { waitDurationDraft, waitDurationSeconds, type WaitDurationUnit } from "../nodeConfig/waitDuration";

type Translate = (es: string, en: string) => string;

interface WaitNodeConfigProps {
  config: Record<string, unknown>;
  tr: Translate;
  onConfigChange: (key: string, value: unknown) => void;
}

function durationSummary(seconds: number): string {
  const safeSeconds = Math.max(0, seconds);
  if (safeSeconds === 0) return "0s";
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const restSeconds = Number((safeSeconds % 60).toPrecision(12));
  return [
    hours ? `${hours}h` : "",
    minutes ? `${minutes}m` : "",
    restSeconds ? `${restSeconds}s` : "",
  ].filter(Boolean).join(" ");
}

export function WaitNodeConfig({ config, tr, onConfigChange }: WaitNodeConfigProps) {
  const [draft, setDraft] = useState(() => waitDurationDraft(config.seconds ?? 0));
  const lastSeconds = useRef(config.seconds);
  const fieldId = useId();
  const { value, unit } = draft;
  const seconds = waitDurationSeconds(value, unit);
  // Only an external configuration change resets the editor. Our own updates
  // must preserve the typed text and unit, including an empty draft or zero.
  useEffect(() => {
    if (Object.is(lastSeconds.current, config.seconds)) return;
    lastSeconds.current = config.seconds;
    setDraft(waitDurationDraft(config.seconds ?? 0));
  }, [config.seconds]);
  const presets = [30, 60, 300, 900, 3600];
  const setDuration = (nextValue: string, nextUnit: WaitDurationUnit = unit) => {
    setDraft({ value: nextValue, unit: nextUnit });
    const nextSeconds = waitDurationSeconds(nextValue, nextUnit);
    // An incomplete/invalid draft is not an implicit zero-second wait.
    lastSeconds.current = nextSeconds ?? "";
    onConfigChange("seconds", lastSeconds.current);
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-line bg-bg-panel p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="rounded-lg border border-rose-300/40 bg-rose-500/10 p-2 text-rose-600 dark:text-rose-200">
              <Clock className="h-5 w-5" />
            </div>
            <div>
              <div className="text-sm font-semibold text-ink-primary">
                {tr("Pausa controlada", "Controlled pause")}
              </div>
              <p className="mt-1 text-xs text-ink-secondary">
                {tr(
                  "El flujo se detiene este tiempo y luego continúa por la salida OK.",
                  "The workflow pauses for this duration and then continues through the OK output.",
                )}
              </p>
            </div>
          </div>
          <span className="rounded-md border border-line bg-bg-input px-2 py-1 font-mono text-xs font-bold text-ink-secondary">
            {seconds === null ? "—" : durationSummary(seconds)}
          </span>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          {presets.map((preset) => (
            <button
              key={preset}
              type="button"
              className={
                "rounded-lg border px-3 py-2 text-sm font-semibold transition " +
                (seconds === preset
                  ? "border-brand-400/60 bg-brand-500/10 text-brand-700 dark:text-brand-100"
                  : "border-line bg-bg-input text-ink-secondary hover:bg-bg-hover")
              }
              onClick={() => {
                const next = waitDurationDraft(preset);
                setDuration(next.value, next.unit);
              }}
            >
              {durationSummary(preset)}
            </button>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-[1fr_160px]">
        <div>
          <label className="label" htmlFor={`${fieldId}-duration`}>{tr("Duración", "Duration")}</label>
          <input
            id={`${fieldId}-duration`}
            type="number"
            min={0}
            step="any"
            required
            className="input mt-1"
            value={value}
            aria-invalid={seconds === null}
            aria-describedby={seconds === null ? `${fieldId}-error` : undefined}
            onChange={(event) => setDuration(event.target.value, unit)}
          />
          {seconds === null && (
            <p id={`${fieldId}-error`} className="mt-1 text-xs text-ink-secondary" role="status">
              {tr("Ingresa una duración válida de 0 o más para guardar o ejecutar.", "Enter a valid duration of 0 or more to save or run.")}
            </p>
          )}
        </div>
        <div>
          <label className="label" htmlFor={`${fieldId}-unit`}>{tr("Unidad", "Unit")}</label>
          <select
            id={`${fieldId}-unit`}
            className="input mt-1"
            value={unit}
            onChange={(event) => setDuration(value, Number(event.target.value) as WaitDurationUnit)}
          >
            <option value={1}>{tr("segundos", "seconds")}</option>
            <option value={60}>{tr("minutos", "minutes")}</option>
            <option value={3600}>{tr("horas", "hours")}</option>
          </select>
        </div>
      </div>
    </div>
  );
}
