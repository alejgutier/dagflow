import { T, useTr } from "../../../../lib/i18n";
import { useEffect, useState } from "react";
import { AlertTriangle, ChevronDown, Loader2, RotateCcw } from "lucide-react";

export type AutoSaveStatus = "idle" | "saving" | "saved" | "error";

interface CanvasAutoSaveStatusProps {
  readOnly: boolean;
  status: AutoSaveStatus;
  error: string | null;
  notesDirty: boolean;
  structureDirty: boolean;
  onRetry: () => void;
  conflict?: boolean;
  onResolveConflict?: () => void;
}

export function CanvasAutoSaveStatus({
  readOnly,
  status,
  error,
  notesDirty,
  structureDirty,
  onRetry,
  conflict,
  onResolveConflict,
}: CanvasAutoSaveStatusProps) {
  const tr = useTr();
  const [detailsOpen, setDetailsOpen] = useState(false);
  useEffect(() => {
    if (status !== "error") setDetailsOpen(false);
  }, [status]);
  if (readOnly) return null;
  if (conflict) {
    return (
      <button type="button" className="command-btn shrink-0 border-amber-400 text-amber-700 dark:text-amber-300" onClick={onResolveConflict}>
        <AlertTriangle className="h-3.5 w-3.5" />
        <T es={"Resolver conflicto"} en={"Resolve conflict"} />
      </button>
    );
  }
  if (status === "saving") {
    return (
      <span className="brand-chip border-blue-300 bg-blue-50 text-blue-700 dark:border-blue-500/40 dark:bg-blue-500/10 dark:text-blue-300">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        <T es={"Guardando..."} en={"Saving..."} />
      </span>
    );
  }
  if (status === "error") {
    return (
      <div className="canvas-autosave-status relative shrink-0">
        <div
          className="canvas-autosave-error"
          role="alert"
          title={error ?? tr("No se pudo guardar automáticamente.", "Could not save automatically.")}
        >
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          <span className="whitespace-nowrap font-semibold"><T es={"No se pudo guardar"} en={"Could not save"} /></span>
          <button
            type="button"
            className="canvas-autosave-action"
            onClick={onRetry}
          >
            <RotateCcw className="h-3 w-3" />
            <T es={"Reintentar"} en={"Retry"} />
          </button>
          <button
            type="button"
            className="canvas-autosave-action"
            aria-expanded={detailsOpen}
            onClick={() => setDetailsOpen((open) => !open)}
          >
            <T es={"Ver detalle"} en={"View details"} />
            <ChevronDown className={`h-3 w-3 transition-transform ${detailsOpen ? "rotate-180" : ""}`} />
          </button>
        </div>
        {detailsOpen && (
          <div className="canvas-autosave-detail" role="status">
            {error ?? tr("No se pudo guardar automáticamente.", "Could not save automatically.")}
          </div>
        )}
      </div>
    );
  }
  if (notesDirty) {
    return (
      <span
        className="brand-chip border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-300"
        title={tr("Hay comentarios pendientes de autoguardado.", "There are pending autosave comments.")}
      >
        <T es={"Comentarios pendientes"} en={"Pending comments"} />
      </span>
    );
  }
  if (structureDirty) {
    return (
      <span
        className="brand-chip border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-300"
        title={tr("Los comentarios estan guardados; el flujo tiene cambios de nodos o conexiones pendientes.", "Comments are saved; the workflow has pending node or connection changes.")}
      >
        <T es={"Flujo pendiente"} en={"pending flow"} />
      </span>
    );
  }
  return null;
}
