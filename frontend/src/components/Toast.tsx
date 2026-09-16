import { createContext, useCallback, useContext, useState } from "react";
import type { ReactNode } from "react";
import { CheckCircle2, AlertCircle, Info, XCircle, X } from "lucide-react";

type ToastKind = "success" | "error" | "info" | "warning";

interface Toast {
  id: number;
  kind: ToastKind;
  title: string;
  message?: string;
  durationMs: number;
}

interface ToastContextValue {
  push: (t: Omit<Toast, "id" | "durationMs" | "message"> & { message?: unknown; durationMs?: number }) => void;
  success: (title: string, message?: unknown) => void;
  error: (title: string, message?: unknown) => void;
  info: (title: string, message?: unknown) => void;
  warning: (title: string, message?: unknown) => void;
}

const ToastCtx = createContext<ToastContextValue | null>(null);

const ICONS: Record<ToastKind, typeof CheckCircle2> = {
  success: CheckCircle2,
  error: XCircle,
  info: Info,
  warning: AlertCircle,
};

const COLORS: Record<ToastKind, string> = {
  success: "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-500/10 dark:text-emerald-200",
  error: "border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-200",
  info: "border-brand-300 bg-brand-50 text-brand-800 dark:border-brand-500/40 dark:bg-brand-500/10 dark:text-brand-200",
  warning: "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200",
};

const ICON_COLORS: Record<ToastKind, string> = {
  success: "text-emerald-600 dark:text-emerald-400",
  error: "text-rose-600 dark:text-rose-400",
  info: "text-brand-600 dark:text-brand-400",
  warning: "text-amber-600 dark:text-amber-400",
};

let nextId = 1;

function toastText(value: unknown): string | undefined {
  if (value == null || value === "") return undefined;
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) {
    return value.map((item) => toastText(item)).filter(Boolean).join(". ");
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const message = record.message ?? record.msg ?? record.detail;
    if (message) return toastText(message);
    try {
      return JSON.stringify(value);
    } catch {
      return "Ocurrió un error inesperado.";
    }
  }
  return String(value);
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);

  const dismiss = useCallback((id: number) => {
    setToasts((ts) => ts.filter((t) => t.id !== id));
  }, []);

  const push = useCallback<ToastContextValue["push"]>(
    ({ kind, title, message, durationMs = 4000 }) => {
      const id = nextId++;
      setToasts((ts) => [...ts, { id, kind, title, message: toastText(message), durationMs }]);
      window.setTimeout(() => dismiss(id), durationMs);
    },
    [dismiss],
  );

  const value: ToastContextValue = {
    push,
    success: (title, message) => push({ kind: "success", title, message }),
    error: (title, message) => push({ kind: "error", title, message }),
    info: (title, message) => push({ kind: "info", title, message }),
    warning: (title, message) => push({ kind: "warning", title, message }),
  };

  return (
    <ToastCtx.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed bottom-4 right-4 z-[100] flex w-full max-w-sm flex-col gap-2">
        {toasts.map((t) => {
          const Icon = ICONS[t.kind];
          return (
            <div
              key={t.id}
              className={`pointer-events-auto flex animate-slide-up items-start gap-3 rounded-lg border p-3 shadow-modal backdrop-blur ${COLORS[t.kind]}`}
              role="status"
            >
              <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${ICON_COLORS[t.kind]}`} />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium text-ink-primary">{t.title}</div>
                {t.message && (
                  <div className="mt-0.5 text-xs text-ink-secondary">{t.message}</div>
                )}
              </div>
              <button
                onClick={() => dismiss(t.id)}
                className="shrink-0 rounded p-1 text-ink-muted hover:bg-white/5 hover:text-ink-primary"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastCtx.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastCtx);
  if (!ctx) {
    // Fallback no-op so components don't crash if mounted outside the provider.
    const noop = () => {};
    return {
      push: noop,
      success: noop,
      error: noop,
      info: noop,
      warning: noop,
    };
  }
  return ctx;
}
