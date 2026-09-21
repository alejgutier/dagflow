import { Play } from "lucide-react";

import type { NodeType } from "../../../../lib/types";

type Translate = (es: string, en: string) => string;

interface NodeConfigFooterProps {
  type: NodeType;
  onClose: () => void;
  onDelete?: () => void;
  onRunFromNode?: () => void;
  onRunFromNodeLabel?: string;
  onRunFromNodeTitle?: string;
  configurationError?: string;
  runConfigurationError?: string;
  setDeleteConfirmOpen: (open: boolean) => void;
  sendEmailAttachmentLimitExceeded: boolean;
  sendEmailExternalAttachmentBlocked: boolean;
  createProjectPending: boolean;
  savePythonScriptFilePending: boolean;
  loadCdpScriptPending: boolean;
  saveCdpScriptPending: boolean;
  onSave: () => void;
  tr: Translate;
}

export function NodeConfigFooter({
  type,
  onClose,
  onDelete,
  onRunFromNode,
  onRunFromNodeLabel,
  onRunFromNodeTitle,
  configurationError,
  runConfigurationError,
  setDeleteConfirmOpen,
  sendEmailAttachmentLimitExceeded,
  sendEmailExternalAttachmentBlocked,
  createProjectPending,
  savePythonScriptFilePending,
  loadCdpScriptPending,
  saveCdpScriptPending,
  onSave,
  tr,
}: NodeConfigFooterProps) {
  const canShowRunButton =
    onRunFromNode && type !== "python_script" && type !== "query_lz" && type !== "sensor" && type !== "sparky";
  const runError = configurationError || runConfigurationError;

  return (
    <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-bg-panel/95 px-5 py-4">
      {onDelete && (
        <button
          type="button"
          className="btn-danger mr-auto"
          onClick={() => setDeleteConfirmOpen(true)}
        >
          {tr("Eliminar nodo", "Delete node")}
        </button>
      )}
      {canShowRunButton && (
        <button
          type="button"
          className="btn-secondary"
          disabled={Boolean(runError) || sendEmailAttachmentLimitExceeded || sendEmailExternalAttachmentBlocked}
          onClick={() => {
            if (runError || sendEmailAttachmentLimitExceeded || sendEmailExternalAttachmentBlocked) return;
            onRunFromNode();
          }}
          title={
            runError ?? (sendEmailAttachmentLimitExceeded
              ? tr("No se puede ejecutar: los adjuntos superan 20 MB.", "Cannot run: attachments exceed 20 MB.")
              : sendEmailExternalAttachmentBlocked
                ? tr("No se puede ejecutar con adjuntos hacia dominios externos.", "Cannot run with attachments to external domains.")
                : onRunFromNodeTitle ?? tr("Ejecuta este nodo con el alcance correcto.", "Run this node with the right scope."))
          }
        >
          <Play className="h-4 w-4" />
          {onRunFromNodeLabel ?? tr("Probar nodo", "Test node")}
        </button>
      )}
      <button type="button" className="btn-secondary" onClick={onClose}>
        {tr("Cancelar", "Cancel")}
      </button>
      <button
        type="button"
        className="btn-primary"
        disabled={
          Boolean(configurationError) ||
          createProjectPending ||
          savePythonScriptFilePending ||
          loadCdpScriptPending ||
          saveCdpScriptPending
        }
        onClick={onSave}
        title={configurationError}
      >
        {createProjectPending
          ? tr("Creando proyecto...", "Creating project...")
          : savePythonScriptFilePending
            ? tr("Guardando .py...", "Saving .py...")
            : loadCdpScriptPending
              ? tr("Cargando archivo CML...", "Loading CML file...")
            : saveCdpScriptPending
              ? tr("Guardando en CML...", "Saving to CML...")
              : tr("Guardar", "Save")}
      </button>
    </div>
  );
}
