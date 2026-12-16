import { T, useTr } from "../lib/i18n";
import { Link } from "react-router-dom";
import { Activity, PlayCircle } from "lucide-react";

import { Modal } from "./Modal";
import type { Execution } from "../lib/types";
import type { ExecutionNavigationState } from "../lib/executionNavigation";

export function ExecutionStartedModal({
  execution,
  onClose,
  navigationState,
  onReviewInCanvas,
}: {
  execution: Execution | null;
  onClose: () => void;
  navigationState?: ExecutionNavigationState;
  onReviewInCanvas?: (execution: Execution) => void;
}) {
  const tr = useTr();
  return (
    <Modal
      open={execution !== null}
      onClose={onClose}
      title={tr("Ejecución iniciada", "Execution started")}
      widthClassName="max-w-lg"
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose}>
            <T es={"Ejecutar en segundo plano"} en={"Run in the background"} />
          </button>
          {execution && onReviewInCanvas && (
            <button type="button" className="btn-primary" onClick={() => onReviewInCanvas(execution)}>
              {tr("Ver ejecución en el canvas", "View run on the canvas")}
            </button>
          )}
          {execution && (
            <Link className={onReviewInCanvas ? "btn-secondary" : "btn-primary"} to={`/executions/${execution.id}`} state={navigationState}>
              <Activity className="h-4 w-4" />
              <T es={"Visualizar ejecución en vivo"} en={"View live execution"} />
            </Link>
          )}
        </>
      }
    >
      <div className="flex items-start gap-3 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-100">
        <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-300">
          <PlayCircle className="h-5 w-5" />
        </div>
        <div>
          <p className="font-semibold"><T es={"Dagflow ya puso el flujo en marcha."} en={"Dagflow already got the flow going."} /></p>
          <p className="mt-1 text-emerald-800/80 dark:text-emerald-100/75">
            <T es={"Puedes abrir el visor en vivo para seguir cada nodo, logs y estado, o dejarlo corriendo en segundo plano."} en={"You can open the live viewer to follow each node, logs and status, or leave it running in the background."} />
          </p>
          {execution && (
            <p className="mt-2 font-mono text-xs text-emerald-800/70 dark:text-emerald-100/65">
              <T es={"ejecución #"} en={"execution #"} />{execution.id}
            </p>
          )}
        </div>
      </div>
    </Modal>
  );
}
