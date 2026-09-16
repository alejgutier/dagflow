import type { ExecutionStatus } from "./types";

export type VisualStatus =
  | ExecutionStatus
  | "ready"
  | "warning"
  | "error"
  | "waiting"
  | "checking"
  | "condition_met"
  | "configured"
  | "pending_config"
  | "inactive"
  | "loading"
  | "planned";

export interface VisualStatusToken {
  labelEs: string;
  labelEn: string;
  hex: string;
  classes: string;
  dot: string;
  bar: string;
}

export const EXECUTION_STATUS_ORDER: ExecutionStatus[] = [
  "success",
  "running",
  "queued",
  "failed",
  "pending",
  "cancelled",
  "paused",
  "skipped",
];

const TOKENS: Record<VisualStatus, VisualStatusToken> = {
  pending: {
    labelEs: "Pendiente",
    labelEn: "Pending",
    hex: "#64748b",
    classes: "bg-slate-100 text-slate-700 ring-slate-300/70 dark:bg-slate-500/10 dark:text-slate-300 dark:ring-slate-500/30",
    dot: "bg-slate-500 dark:bg-slate-400",
    bar: "bg-slate-500",
  },
  queued: {
    labelEs: "En cola",
    labelEn: "Queued",
    hex: "#38bdf8",
    classes: "bg-sky-50 text-sky-700 ring-sky-300/70 dark:bg-sky-500/10 dark:text-sky-300 dark:ring-sky-500/35",
    dot: "bg-sky-500 dark:bg-sky-400",
    bar: "bg-sky-500",
  },
  running: {
    labelEs: "Ejecutando",
    labelEn: "Running",
    hex: "#6366f1",
    classes: "bg-brand-50 text-brand-700 ring-brand-300/70 dark:bg-brand-500/10 dark:text-brand-200 dark:ring-brand-500/40",
    dot: "bg-brand-500 dark:bg-brand-400",
    bar: "bg-brand-500",
  },
  waiting: {
    labelEs: "En espera",
    labelEn: "Waiting",
    hex: "#0ea5e9",
    classes: "bg-sky-50 text-sky-700 ring-sky-300/70 dark:bg-sky-500/10 dark:text-sky-300 dark:ring-sky-500/35",
    dot: "bg-sky-500 dark:bg-sky-400",
    bar: "bg-sky-500",
  },
  checking: {
    labelEs: "Revisando",
    labelEn: "Checking",
    hex: "#6366f1",
    classes: "bg-brand-50 text-brand-700 ring-brand-300/70 dark:bg-brand-500/10 dark:text-brand-200 dark:ring-brand-500/40",
    dot: "bg-brand-500 dark:bg-brand-400",
    bar: "bg-brand-500",
  },
  condition_met: {
    labelEs: "Condicion cumplida",
    labelEn: "Condition met",
    hex: "#10b981",
    classes: "bg-emerald-50 text-emerald-700 ring-emerald-300/70 dark:bg-emerald-500/10 dark:text-emerald-300 dark:ring-emerald-500/40",
    dot: "bg-emerald-500 dark:bg-emerald-400",
    bar: "bg-emerald-500",
  },
  success: {
    labelEs: "Exito",
    labelEn: "Success",
    hex: "#10b981",
    classes: "bg-emerald-50 text-emerald-700 ring-emerald-300/70 dark:bg-emerald-500/10 dark:text-emerald-300 dark:ring-emerald-500/40",
    dot: "bg-emerald-500 dark:bg-emerald-400",
    bar: "bg-emerald-500",
  },
  failed: {
    labelEs: "Fallo",
    labelEn: "Failed",
    hex: "#e11d48",
    classes: "bg-rose-50 text-rose-700 ring-rose-300/70 dark:bg-rose-500/10 dark:text-rose-300 dark:ring-rose-500/40",
    dot: "bg-rose-500 dark:bg-rose-400",
    bar: "bg-rose-500",
  },
  cancelled: {
    labelEs: "Cancelado",
    labelEn: "Cancelled",
    hex: "#d97706",
    classes: "bg-amber-50 text-amber-800 ring-amber-300/80 dark:bg-amber-500/10 dark:text-amber-300 dark:ring-amber-500/40",
    dot: "bg-amber-500 dark:bg-amber-400",
    bar: "bg-amber-500",
  },
  paused: {
    labelEs: "Pausado",
    labelEn: "Paused",
    hex: "#a855f7",
    classes: "bg-purple-50 text-purple-700 ring-purple-300/70 dark:bg-purple-500/10 dark:text-purple-300 dark:ring-purple-500/35",
    dot: "bg-purple-500 dark:bg-purple-400",
    bar: "bg-purple-500",
  },
  skipped: {
    labelEs: "Saltado",
    labelEn: "Skipped",
    hex: "#94a3b8",
    classes: "bg-slate-100 text-slate-600 ring-slate-300/70 dark:bg-slate-500/10 dark:text-slate-400 dark:ring-slate-500/30",
    dot: "bg-slate-500 dark:bg-slate-400",
    bar: "bg-slate-400",
  },
  ready: {
    labelEs: "Listo",
    labelEn: "Ready",
    hex: "#10b981",
    classes: "bg-emerald-50 text-emerald-700 ring-emerald-300/70 dark:bg-emerald-500/10 dark:text-emerald-300 dark:ring-emerald-500/40",
    dot: "bg-emerald-500 dark:bg-emerald-400",
    bar: "bg-emerald-500",
  },
  configured: {
    labelEs: "Configurado",
    labelEn: "Configured",
    hex: "#2563eb",
    classes: "bg-blue-50 text-blue-700 ring-blue-300/70 dark:bg-blue-500/10 dark:text-blue-300 dark:ring-blue-500/40",
    dot: "bg-blue-500 dark:bg-blue-400",
    bar: "bg-blue-500",
  },
  warning: {
    labelEs: "Alerta",
    labelEn: "Warning",
    hex: "#d97706",
    classes: "bg-amber-50 text-amber-800 ring-amber-300/80 dark:bg-amber-500/10 dark:text-amber-300 dark:ring-amber-500/40",
    dot: "bg-amber-500 dark:bg-amber-400",
    bar: "bg-amber-500",
  },
  pending_config: {
    labelEs: "Pendiente",
    labelEn: "Pending config",
    hex: "#d97706",
    classes: "bg-amber-50 text-amber-800 ring-amber-300/80 dark:bg-amber-500/10 dark:text-amber-300 dark:ring-amber-500/40",
    dot: "bg-amber-500 dark:bg-amber-400",
    bar: "bg-amber-500",
  },
  error: {
    labelEs: "Error",
    labelEn: "Error",
    hex: "#e11d48",
    classes: "bg-rose-50 text-rose-700 ring-rose-300/70 dark:bg-rose-500/10 dark:text-rose-300 dark:ring-rose-500/40",
    dot: "bg-rose-500 dark:bg-rose-400",
    bar: "bg-rose-500",
  },
  inactive: {
    labelEs: "Inactivo",
    labelEn: "Inactive",
    hex: "#64748b",
    classes: "bg-slate-100 text-slate-700 ring-slate-300/70 dark:bg-slate-500/10 dark:text-slate-300 dark:ring-slate-500/30",
    dot: "bg-slate-500 dark:bg-slate-400",
    bar: "bg-slate-500",
  },
  loading: {
    labelEs: "Revisando",
    labelEn: "Checking",
    hex: "#94a3b8",
    classes: "bg-slate-100 text-slate-600 ring-slate-300/70 dark:bg-slate-500/10 dark:text-slate-400 dark:ring-slate-500/30",
    dot: "bg-slate-500 dark:bg-slate-400",
    bar: "bg-slate-400",
  },
  planned: {
    labelEs: "Programado",
    labelEn: "Planned",
    hex: "#38bdf8",
    classes: "bg-sky-50 text-sky-700 ring-sky-300/70 dark:bg-sky-500/10 dark:text-sky-300 dark:ring-sky-500/35",
    dot: "bg-sky-500 dark:bg-sky-400",
    bar: "bg-sky-500",
  },
};

export function getVisualStatusToken(status: VisualStatus | string | null | undefined): VisualStatusToken {
  if (status && status in TOKENS) return TOKENS[status as VisualStatus];
  return TOKENS.pending;
}

export function visualStatusHex(status: VisualStatus | string | null | undefined): string {
  return getVisualStatusToken(status).hex;
}

export function visualStatusBarClass(status: VisualStatus | string | null | undefined): string {
  return getVisualStatusToken(status).bar;
}
