import clsx from "clsx";
import {
  CheckCircle2,
  XCircle,
  Clock3,
  CircleDashed,
  Ban,
  AlertTriangle,
  Loader2,
  PauseCircle,
  type LucideIcon,
} from "lucide-react";
import { useLanguage } from "../lib/i18n";
import { getVisualStatusToken, type VisualStatus } from "../lib/status";
import type { ExecutionStatus } from "../lib/types";

const ICONS: Partial<Record<VisualStatus, LucideIcon | null>> = {
  pending: CircleDashed,
  queued: Clock3,
  running: null,
  waiting: Clock3,
  checking: Loader2,
  condition_met: CheckCircle2,
  success: CheckCircle2,
  failed: XCircle,
  cancelled: Ban,
  paused: PauseCircle,
  skipped: Clock3,
  ready: CheckCircle2,
  configured: CheckCircle2,
  warning: AlertTriangle,
  pending_config: AlertTriangle,
  error: XCircle,
  inactive: Ban,
  loading: Loader2,
  planned: Clock3,
};

export function StatusBadge({
  status,
  label,
  compact = false,
  className,
  title,
}: {
  status: ExecutionStatus | VisualStatus | string;
  label?: string;
  compact?: boolean;
  className?: string;
  title?: string;
}) {
  const { language } = useLanguage();
  const s = (status as VisualStatus) ?? "pending";
  const m = getVisualStatusToken(s);
  const Icon = ICONS[s as VisualStatus] ?? CircleDashed;
  const text = label ?? (language === "en" ? m.labelEn : m.labelEs);
  return (
    <span
      className={clsx("badge", compact && "px-2 py-0.5 text-[11px]", m.classes, className)}
      title={title}
    >
      {s === "running" ? (
        <span className="relative flex h-2 w-2">
          <span className="status-dot-running-pulse absolute inset-0 animate-pulse-dot rounded-full" />
          <span className={clsx("relative h-2 w-2 rounded-full", m.dot)} />
        </span>
      ) : s === "loading" || s === "checking" ? (
        <Loader2 className="h-3 w-3 animate-spin" />
      ) : Icon ? (
        <Icon className="h-3 w-3" />
      ) : (
        <span className={clsx("h-2 w-2 rounded-full", m.dot)} />
      )}
      {text}
    </span>
  );
}
