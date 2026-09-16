import { Clock } from "lucide-react";

type Translate = (es: string, en: string) => string;

interface WaitNodeConfigProps {
  config: Record<string, unknown>;
  tr: Translate;
  onConfigChange: (key: string, value: unknown) => void;
}

function durationSummary(seconds: number): string {
  const safeSeconds = Math.max(0, Math.round(Number(seconds) || 0));
  if (safeSeconds === 0) return "0s";
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const restSeconds = safeSeconds % 60;
  return [
    hours ? `${hours}h` : "",
    minutes ? `${minutes}m` : "",
    restSeconds ? `${restSeconds}s` : "",
  ].filter(Boolean).join(" ");
}

export function WaitNodeConfig({ config, tr, onConfigChange }: WaitNodeConfigProps) {
  const seconds = Math.max(0, Number(config.seconds ?? 0) || 0);
  const unit = seconds >= 3600 && seconds % 3600 === 0 ? 3600 : seconds >= 60 && seconds % 60 === 0 ? 60 : 1;
  const value = Math.max(0, Math.round(seconds / unit));
  const presets = [30, 60, 300, 900, 3600];
  const setDuration = (nextValue: number, nextUnit = unit) => {
    onConfigChange("seconds", Math.max(0, Math.round(Number(nextValue) || 0)) * nextUnit);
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
            {durationSummary(seconds)}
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
              onClick={() => onConfigChange("seconds", preset)}
            >
              {durationSummary(preset)}
            </button>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-[1fr_160px]">
        <div>
          <label className="label">{tr("Duración", "Duration")}</label>
          <input
            type="number"
            min={0}
            className="input mt-1"
            value={value}
            onChange={(event) => setDuration(Number(event.target.value), unit)}
          />
        </div>
        <div>
          <label className="label">{tr("Unidad", "Unit")}</label>
          <select
            className="input mt-1"
            value={unit}
            onChange={(event) => setDuration(value, Number(event.target.value))}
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
