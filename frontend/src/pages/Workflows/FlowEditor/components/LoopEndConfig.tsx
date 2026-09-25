import { T } from "../../../../lib/i18n";
import { ExecutionsApi } from "../../../../lib/api";
import { formatNodeDurationMs } from "../../../../lib/nodeReuse";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { AlertTriangle, ArrowRight, CheckCircle2, Eye, FolderOpen, Repeat2, Route } from "lucide-react";
import { readLoopEndSummary } from "../loopEndSummary";

type Translate = (es: string, en: string) => string;

interface LoopEndConfigProps {
  tr: Translate;
  executionId?: number | null;
  nodeKey?: string | null;
  onPreview?: () => void;
}

export function LoopEndConfig({ tr, executionId, nodeKey, onPreview }: LoopEndConfigProps) {
  const [visibleIterations, setVisibleIterations] = useState(100);
  const { data: xcoms } = useQuery({
    queryKey: ["loop-end-summary", executionId, nodeKey],
    queryFn: () => ExecutionsApi.xcoms(executionId!, nodeKey!),
    enabled: Boolean(executionId && nodeKey),
    refetchInterval: (query) => query.state.data?.some((item) => item.key === "loop_total_duration_ms") ? false : 2_000,
  });
  const summary = readLoopEndSummary(xcoms ?? []);
  const iterationTimings = summary.timings;
  const totalMs = summary.totalDurationMs;
  const completedIterations = iterationTimings.length;
  const successfulIterations = iterationTimings.filter((item) => item.status === "success").length;

  return (
    <div className="space-y-4">
      {onPreview && (
        <button type="button" className="btn-secondary" onClick={onPreview}>
          <Eye className="h-4 w-4" />
          {tr("Previsualizar iteraciones", "Preview iterations")}
        </button>
      )}
      {totalMs !== null && (
        <div className="rounded-lg border border-brand-300/60 bg-brand-500/10 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-sm font-bold text-ink-primary">
                {tr("Tiempo total del loop", "Total loop time")}
                {executionId ? ` · #${executionId}` : ""}
              </div>
              <div className="mt-1 text-xs text-ink-secondary">
                {completedIterations} {tr("iteraciones registradas", "recorded iterations")}
                {completedIterations > 0 && ` · ${successfulIterations} ${tr("exitosas", "successful")}`}
              </div>
            </div>
            <span className="font-mono text-lg font-bold text-brand-700 dark:text-brand-200">
              {formatNodeDurationMs(totalMs)}
            </span>
          </div>
          {iterationTimings.length > 0 && (
            <div className="mt-3 max-h-64 overflow-auto rounded-lg border border-line bg-bg-panel">
              <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 border-b border-line px-3 py-2 text-[11px] font-bold text-ink-secondary">
                <span>{tr("Iteración y valor", "Iteration and value")}</span>
                <span>{tr("Duración", "Duration")}</span>
              </div>
              {iterationTimings.slice(0, visibleIterations).map((item) => (
                <div key={item.iteration} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-b border-line px-3 py-2 text-xs last:border-b-0">
                  <div className="min-w-0">
                    <span className="font-semibold text-ink-primary">#{item.iteration}</span>
                    {item.value !== null && item.value !== undefined && (
                      <span className="ml-2 break-all text-ink-secondary">{String(item.value)}</span>
                    )}
                    {item.status !== "success" && (
                      <span className="ml-2 text-amber-600">
                        {item.status === "cancelled" ? tr("Cancelada", "Cancelled") : tr("Fallida", "Failed")}
                      </span>
                    )}
                  </div>
                  <span className="font-mono font-semibold text-ink-primary">{formatNodeDurationMs(item.duration_ms)}</span>
                </div>
              ))}
              {iterationTimings.length > visibleIterations && (
                <button
                  type="button"
                  className="w-full px-3 py-2 text-left text-xs font-semibold text-brand-700 hover:bg-bg-subtle dark:text-brand-200"
                  onClick={() => setVisibleIterations((count) => count + 100)}
                >
                  {tr("Mostrar más iteraciones", "Show more iterations")}
                  {` (${iterationTimings.length - visibleIterations})`}
                </button>
              )}
            </div>
          )}
        </div>
      )}
      <div className="rounded-lg border border-brand-300/60 bg-brand-500/10 p-4">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-brand-300/50 bg-bg-panel text-brand-700 shadow-sm dark:text-brand-200">
            <Repeat2 className="h-5 w-5" />
          </span>
          <div>
            <div className="text-sm font-bold text-ink-primary">
              {tr("Loop End cierra la zona repetible", "Loop End closes the repeatable section")}
            </div>
            <p className="mt-1 text-xs leading-5 text-ink-secondary">
              {tr(
                "Conecta aquí el último nodo que debe repetirse. Este nodo no transforma datos: reúne el resultado de las vueltas y deja un resumen consultable.",
                "Connect the last node that should repeat here. This node does not transform data: it gathers pass results and stores a readable summary.",
              )}
            </p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <div className="rounded-lg border border-line bg-bg-panel p-3">
          <CheckCircle2 className="mb-2 h-4 w-4 text-emerald-600" />
          <div className="text-sm font-bold text-ink-primary">{tr("Éxitos", "Successes")}</div>
          <div className="mt-1 text-xs leading-5 text-ink-secondary">
            {tr("Cuántas vueltas terminaron bien.", "How many passes completed successfully.")}
          </div>
          <div className="mt-2 font-mono text-[11px] font-bold text-ink-muted"><T es={"iteraciones_éxito"} en={"success_iterations"} /></div>
        </div>
        <div className="rounded-lg border border-line bg-bg-panel p-3">
          <AlertTriangle className="mb-2 h-4 w-4 text-amber-600" />
          <div className="text-sm font-bold text-ink-primary">{tr("Fallos", "Failures")}</div>
          <div className="mt-1 text-xs leading-5 text-ink-secondary">
            {tr("Qué vueltas fallaron si el ciclo siguió ejecutando.", "Which passes failed if the loop continued running.")}
          </div>
          <div className="mt-2 font-mono text-[11px] font-bold text-ink-muted"><T es={"iteraciones_fallidas"} en={"failed_iterations"} /></div>
        </div>
        <div className="rounded-lg border border-line bg-bg-panel p-3">
          <FolderOpen className="mb-2 h-4 w-4 text-brand-600" />
          <div className="text-sm font-bold text-ink-primary">{tr("Salidas", "Outputs")}</div>
          <div className="mt-1 text-xs leading-5 text-ink-secondary">
            {tr("Rutas generadas por los nodos del bloque.", "Paths generated by nodes inside the block.")}
          </div>
          <div className="mt-2 font-mono text-[11px] font-bold text-ink-muted"><T es={"rutas_de_salida"} en={"exit_routes"} /></div>
        </div>
      </div>

      <div className="rounded-lg border border-line bg-bg-panel p-4">
        <div className="mb-3 flex items-center gap-2">
          <Route className="h-4 w-4 text-brand-600" />
          <div className="text-sm font-bold text-ink-primary">
            {tr("Conexiones recomendadas", "Recommended connections")}
          </div>
        </div>
        <div className="grid grid-cols-[1fr_auto_1fr_auto_1fr] items-center gap-2 text-xs font-bold text-ink-secondary">
          <div className="rounded-lg border border-line bg-bg-subtle px-3 py-2 text-center"><T es={"Inicio de bucle"} en={"Loop Start"} /></div>
          <ArrowRight className="h-4 w-4 text-brand-600" />
          <div className="rounded-lg border border-line bg-bg-subtle px-3 py-2 text-center">
            {tr("Bloque", "Block")}
          </div>
          <ArrowRight className="h-4 w-4 text-brand-600" />
          <div className="rounded-lg border border-line bg-bg-subtle px-3 py-2 text-center"><T es={"Fin del bucle"} en={"End of loop"} /></div>
        </div>
        <p className="mt-3 text-xs leading-5 text-ink-secondary">
          {tr(
            "Opcionalmente dibuja una conexión de Loop End hacia Loop Start para cerrar visualmente el ciclo en el canvas. Dagflow la trata como cierre visual, no como dependencia infinita.",
            "Optionally draw a connection from Loop End to Loop Start to visually close the loop on the canvas. Dagflow treats it as a visual closure, not an infinite dependency.",
          )}
        </p>
      </div>
    </div>
  );
}
