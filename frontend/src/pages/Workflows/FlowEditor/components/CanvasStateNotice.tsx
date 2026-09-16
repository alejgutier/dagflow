import { useTr } from "../../../../lib/i18n";
import { useEffect, useState } from "react";
import { Minimize2, type LucideIcon } from "lucide-react";

export const EXECUTION_NOTICE_AUTO_COLLAPSE_MS = 3_000;

export interface CanvasNoticeState {
  kind: "idle" | "running" | "sensor_waiting" | "scheduled_waiting" | "paused" | "finished" | "error";
  label: string;
  detail: string;
  className: string;
  Icon: LucideIcon;
  pulse?: boolean;
  noticeKey?: string;
  compactLabel?: string;
}

interface CanvasStateNoticeProps {
  state: CanvasNoticeState;
  side: "left" | "right";
  sensorNoticeCollapsed: boolean;
  onSensorNoticeCollapsedChange: (collapsed: boolean) => void;
}

export function CanvasStateNotice({
  state,
  side,
  sensorNoticeCollapsed,
  onSensorNoticeCollapsedChange,
}: CanvasStateNoticeProps) {
  const tr = useTr();
  const CanvasStateIcon = state.Icon;
  const collapsibleSensorNotice =
    side === "right" && ["sensor_waiting", "paused"].includes(state.kind);
  const collapsibleExecutionNotice =
    side === "left" && ["running", "finished", "error"].includes(state.kind);
  const [executionNoticeCollapsed, setExecutionNoticeCollapsed] = useState(false);
  const noticeName = state.kind === "sensor_waiting" ? "sensor activo" : "sensor pausado";

  useEffect(() => {
    if (!collapsibleExecutionNotice) {
      setExecutionNoticeCollapsed(false);
      return;
    }
    setExecutionNoticeCollapsed(false);
    const collapseTimer = window.setTimeout(
      () => setExecutionNoticeCollapsed(true),
      EXECUTION_NOTICE_AUTO_COLLAPSE_MS,
    );
    return () => window.clearTimeout(collapseTimer);
  }, [collapsibleExecutionNotice, state.noticeKey]);

  if (state.kind === "idle") return null;

  if (collapsibleExecutionNotice && executionNoticeCollapsed) {
    const running = state.kind === "running";
    return (
      <button
        type="button"
        className={
          "absolute left-3 top-3 z-20 flex h-[52px] w-[52px] flex-col items-center justify-center gap-0.5 rounded-xl border shadow-card backdrop-blur-md transition-all hover:-translate-y-0.5 hover:shadow-glow " +
          (running
            ? "border-brand-400 bg-brand-600 text-white dark:border-brand-300/70 dark:bg-brand-700 "
            : state.className)
        }
        onClick={() => setExecutionNoticeCollapsed(false)}
        title={`Expandir aviso: ${state.label}. ${state.detail}`}
        aria-label={`Expandir aviso: ${state.label}`}
        data-testid="canvas-execution-notice-compact"
        data-execution-state={state.kind}
      >
        <CanvasStateIcon className={"h-[18px] w-[18px] " + (running ? "animate-pulse" : "")} />
        <span className="max-w-[44px] truncate text-[8px] font-black leading-none">
          {state.compactLabel ?? "Ejec."}
        </span>
      </button>
    );
  }

  if (collapsibleSensorNotice && sensorNoticeCollapsed) {
    return (
      <button
        type="button"
        className={
          "absolute right-3 top-3 z-20 flex h-10 w-10 items-center justify-center rounded-lg border shadow-card backdrop-blur-md transition-all hover:-translate-y-0.5 hover:shadow-glow " +
          state.className
        }
        onClick={() => onSensorNoticeCollapsedChange(false)}
        title={`Expandir aviso de ${noticeName}`}
        aria-label={`Expandir aviso de ${noticeName}`}
      >
        <CanvasStateIcon className="h-4 w-4" />
      </button>
    );
  }

  return (
    <div
      className={
        "pointer-events-none absolute top-3 z-10 flex " +
        (side === "left" ? "left-3 justify-start" : "right-3 justify-end")
      }
      style={{ width: "min(420px, calc(50% - 1rem))" }}
    >
      <div
        className={
          "flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold shadow-card backdrop-blur-md " +
          state.className
        }
      >
        <CanvasStateIcon
          className={
            "h-4 w-4 shrink-0 " +
            (state.pulse ? "animate-pulse" : "")
          }
        />
        <div className="min-w-0">
          <div className="truncate">{state.label}</div>
          <div className="truncate text-[10px] font-semibold opacity-90">
            {state.detail}
          </div>
        </div>
        {(collapsibleSensorNotice || collapsibleExecutionNotice) && (
          <button
            type="button"
            className="pointer-events-auto ml-auto flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-current/20 bg-white/25 text-current transition hover:bg-white/40 dark:bg-black/15 dark:hover:bg-black/25"
            onClick={() => {
              if (collapsibleExecutionNotice) {
                setExecutionNoticeCollapsed(true);
              } else {
                onSensorNoticeCollapsedChange(true);
              }
            }}
            title={tr("Contraer aviso", "Collapse notice")}
            aria-label={
              collapsibleExecutionNotice
                ? tr(`Contraer aviso: ${state.label}`, `Collapse notice: ${state.label}`)
                : tr(`Contraer aviso de ${noticeName}`, `Collapse notice from ${noticeName}`)
            }
          >
            <Minimize2 className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}
