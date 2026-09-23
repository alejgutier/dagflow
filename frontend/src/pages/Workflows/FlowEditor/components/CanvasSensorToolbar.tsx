import { T } from "../../../../lib/i18n";
import { Loader2, PauseCircle, Radar } from "lucide-react";

import type { WorkflowSensorSummary } from "../../../../lib/types";

type SensorStatus = WorkflowSensorSummary["status"];

interface CanvasSensorToolbarProps {
  summary: {
    total: number;
    active: number;
    paused: number;
  };
  status: SensorStatus;
  menuOpen: boolean;
  busy: boolean;
  disabled?: boolean;
  onMenuOpenChange: (open: boolean | ((current: boolean) => boolean)) => void;
  onToggleAll: (enabled: boolean) => void;
}

export function CanvasSensorToolbar({
  summary,
  status,
  menuOpen,
  busy,
  disabled,
  onMenuOpenChange,
  onToggleAll,
}: CanvasSensorToolbarProps) {
  if (summary.total === 0) return null;
  const label =
    status === "active"
      ? "Pausar sensores"
      : status === "paused"
        ? "Activar sensores"
        : "Sensores mixtos";
  const title =
    status === "active"
      ? "Pausar todos los sensores del flujo"
      : status === "paused"
        ? "Activar todos los sensores del flujo desde ahora"
        : "Hay sensores activos y pausados. Elige una acción.";

  return (
    <div className="command-group relative">
      <button
        type="button"
        className={`command-btn ${
          status === "active"
            ? "command-btn-warning"
            : status === "paused"
              ? "command-btn-success"
              : ""
        }`}
        onClick={() => {
          if (busy) return;
          if (status === "mixed") {
            onMenuOpenChange((open) => !open);
            return;
          }
          onToggleAll(status !== "active");
        }}
        disabled={busy || disabled}
        aria-haspopup={status === "mixed" ? "menu" : undefined}
        aria-expanded={status === "mixed" ? menuOpen : undefined}
        title={title}
      >
        {busy ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : status === "active" ? (
          <PauseCircle className="h-3.5 w-3.5" />
        ) : (
          <Radar className="h-3.5 w-3.5" />
        )}
        {label}
        <span className="rounded-full border border-current/20 px-1.5 py-0.5 text-[10px] leading-none opacity-90">
          {summary.active}/{summary.total}
        </span>
      </button>
      {menuOpen && status === "mixed" && (
        <div className="absolute left-0 top-[calc(100%+6px)] z-40 w-60 rounded-lg border border-line bg-bg-panel p-2 text-xs shadow-modal">
          <div className="px-2 py-1.5 font-semibold text-ink-primary">
            {summary.active} <T es={"activos ·"} en={"assets ·"} /> {summary.paused} <T es={"pausados"} en={"leisurely"} />
          </div>
          <button
            type="button"
            className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-ink-secondary transition-colors hover:bg-bg-hover hover:text-ink-primary"
            onClick={() => onToggleAll(true)}
          >
            <Radar className="h-3.5 w-3.5 text-emerald-400" />
            <T es={"Activar todos desde ahora"} en={"Activate all from now"} />
          </button>
          <button
            type="button"
            className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-ink-secondary transition-colors hover:bg-bg-hover hover:text-ink-primary"
            onClick={() => onToggleAll(false)}
          >
            <PauseCircle className="h-3.5 w-3.5 text-amber-400" />
            <T es={"Pausar todos"} en={"Pause all"} />
          </button>
        </div>
      )}
    </div>
  );
}
