import { T, useTr } from "../../../../lib/i18n";
import type { Dispatch, SetStateAction } from "react";
import {
  ArrowLeft,
  Boxes,
  Copy,
  GitBranch,
  Loader2,
  Map as MapIcon,
  Play,
  Redo2,
  RotateCcw,
  Square,
  Tags,
  Trash2,
  Undo2,
  X,
} from "lucide-react";

import { CanvasSensorToolbar } from "./CanvasSensorToolbar";
import { ResponsiveCanvasToolbar } from "./ResponsiveCanvasToolbar";
import type { WorkflowSensorSummary } from "../../../../lib/types";

interface SensorSummary {
  total: number;
  active: number;
  paused: number;
}

interface CanvasCommandToolbarProps {
  compactChrome: boolean;
  isEditingSuperNode: boolean;
  activeSuperNodeId: string | null;
  activeSuperNodeLabel: string;
  activeSuperNodeRunDisabled: boolean;
  activeSuperNodeResetDisabled: boolean;
  activeSuperNodeStopDisabled: boolean;
  activeSuperNodeRunPending: boolean;
  activeSuperNodeResetPending: boolean;
  activeSuperNodeStopPending: boolean;
  activeSuperNodeStopTitle: string;
  selectedNodeCount: number;
  selectedNodesLabel: string;
  canCreateSuperNode: boolean;
  selectedRootSuperNodeId: string | null;
  hasSelectedRunnableNodes: boolean;
  selectedActionIsMulti: boolean;
  selectedActionHasValidationIssues: boolean;
  selectedActionRunPending: boolean;
  selectedActionResetPending: boolean;
  selectedActionStopPending: boolean;
  selectedActionStopDisabled: boolean;
  selectedActionStopTitle: string;
  duplicateSavePending: boolean;
  showMiniMap: boolean;
  showEdgeLabels: boolean;
  canUndoCanvas: boolean;
  canRedoCanvas: boolean;
  runWorkflowVisible: boolean;
  runWorkflowPending: boolean;
  canRunWorkflow: boolean;
  rootSensorSummary: SensorSummary;
  rootSensorStatus: WorkflowSensorSummary["status"];
  sensorMenuOpen: boolean;
  sensorToolbarBusy: boolean;
  sensorToolbarDisabled: boolean;
  deleteSelectedLabel: string;
  clearSelectionLabel: string;
  onExitSuperNode: () => void;
  onUndoCanvas: () => void;
  onRedoCanvas: () => void;
  onAutoLayout: () => void;
  onRunWorkflow?: () => void;
  onSensorMenuOpenChange: Dispatch<SetStateAction<boolean>>;
  onToggleAllSensors: (enabled: boolean) => void;
  onRunActiveSuperNode: () => void;
  onResetActiveSuperNode: () => void;
  onStopActiveSuperNode: () => void;
  onOpenCreateSuperNodeDialog: () => void;
  onExtractSuperNodeContents: (nodeId: string) => void;
  onDuplicateSelectedNodes: () => void;
  onRunSelectedAction: () => void;
  onResetSelectedAction: () => void;
  onStopSelectedAction: () => void;
  onDeleteSelectedNodes: () => void;
  onClearSelection: () => void;
  onToggleMiniMap: () => void;
  onToggleEdgeLabels: () => void;
}

export function CanvasCommandToolbar({
  compactChrome,
  isEditingSuperNode,
  activeSuperNodeId,
  activeSuperNodeLabel,
  activeSuperNodeRunDisabled,
  activeSuperNodeResetDisabled,
  activeSuperNodeStopDisabled,
  activeSuperNodeRunPending,
  activeSuperNodeResetPending,
  activeSuperNodeStopPending,
  activeSuperNodeStopTitle,
  selectedNodeCount,
  selectedNodesLabel,
  canCreateSuperNode,
  selectedRootSuperNodeId,
  hasSelectedRunnableNodes,
  selectedActionIsMulti,
  selectedActionHasValidationIssues,
  selectedActionRunPending,
  selectedActionResetPending,
  selectedActionStopPending,
  selectedActionStopDisabled,
  selectedActionStopTitle,
  duplicateSavePending,
  showMiniMap,
  showEdgeLabels,
  canUndoCanvas,
  canRedoCanvas,
  runWorkflowVisible,
  runWorkflowPending,
  canRunWorkflow,
  rootSensorSummary,
  rootSensorStatus,
  sensorMenuOpen,
  sensorToolbarBusy,
  sensorToolbarDisabled,
  deleteSelectedLabel,
  clearSelectionLabel,
  onExitSuperNode,
  onUndoCanvas,
  onRedoCanvas,
  onAutoLayout,
  onRunWorkflow,
  onSensorMenuOpenChange,
  onToggleAllSensors,
  onRunActiveSuperNode,
  onResetActiveSuperNode,
  onStopActiveSuperNode,
  onOpenCreateSuperNodeDialog,
  onExtractSuperNodeContents,
  onDuplicateSelectedNodes,
  onRunSelectedAction,
  onResetSelectedAction,
  onStopSelectedAction,
  onDeleteSelectedNodes,
  onClearSelection,
  onToggleMiniMap,
  onToggleEdgeLabels,
}: CanvasCommandToolbarProps) {
  const tr = useTr();
  const selected = selectedNodeCount > 0 && hasSelectedRunnableNodes;
  const superNode = !selected && isEditingSuperNode && !!activeSuperNodeId;
  const primary = <>
    {selected && <span className="command-chip" title={`${selectedNodeCount} ${selectedNodesLabel}`}>{selectedNodeCount}</span>}
    {(selected || superNode) && <>
      <button type="button" className="command-btn command-btn-success" aria-label={tr("Ejecutar selección", "Run selection")}
        title={tr("Ejecutar selección", "Run selection")} onClick={selected ? onRunSelectedAction : onRunActiveSuperNode}
        disabled={selected ? selectedActionRunPending : activeSuperNodeRunDisabled}>
        {(selected ? selectedActionRunPending : activeSuperNodeRunPending) ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}<span>{tr("Ejecutar", "Run")}</span>
      </button>
      <button type="button" className="command-btn command-btn-warning" aria-label={tr("Reiniciar selección", "Reset selection")}
        title={tr("Reiniciar selección y nodos posteriores", "Reset selection and downstream nodes")} onClick={selected ? onResetSelectedAction : onResetActiveSuperNode}
        disabled={selected ? selectedActionResetPending : activeSuperNodeResetDisabled}>
        {(selected ? selectedActionResetPending : activeSuperNodeResetPending) ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />}<span>{tr("Reiniciar", "Reset")}</span>
      </button>
      <button type="button" className="command-btn command-btn-danger" aria-label={tr("Detener selección", "Stop selection")}
        title={selected ? selectedActionStopTitle : activeSuperNodeStopTitle} onClick={selected ? onStopSelectedAction : onStopActiveSuperNode}
        disabled={selected ? selectedActionStopDisabled : activeSuperNodeStopDisabled}>
        {(selected ? selectedActionStopPending : activeSuperNodeStopPending) ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Square className="h-3.5 w-3.5" />}<span>{tr("Detener", "Stop")}</span>
      </button>
    </>}
    {!selected && !superNode && <>
      <button type="button" className="command-btn command-btn-icon" onClick={onUndoCanvas} disabled={!canUndoCanvas} title={tr("Deshacer", "Undo")} aria-label={tr("Deshacer", "Undo")}><Undo2 className="h-3.5 w-3.5" /></button>
      <button type="button" className="command-btn" onClick={onAutoLayout} title={tr("Ordenar nodos", "Arrange nodes")} aria-label={tr("Ordenar nodos", "Arrange nodes")}><GitBranch className="h-3.5 w-3.5" /><span>{tr("Ordenar", "Arrange")}</span></button>
    </>}
  </>;
  return (
    <ResponsiveCanvasToolbar primary={primary}>
    <div className="toolbar-surface command-rail canvas-all-actions flex min-h-10 min-w-0 max-w-full flex-1 flex-wrap items-center gap-1 p-1">
      <div className="command-group">
        {isEditingSuperNode ? (
          <button
            type="button"
            className="command-btn command-btn-active"
            onClick={onExitSuperNode}
            title={tr("Volver al flujo principal", "Return to main flow")}
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <T es={"Volver"} en={"Return"} />
          </button>
        ) : (
          <>
            <button
              type="button"
              className="command-btn command-btn-icon"
              onClick={onUndoCanvas}
              disabled={!canUndoCanvas}
              aria-label={tr("Deshacer", "Undo")}
              title={tr("Deshacer último cambio del canvas (Ctrl/Cmd + Z)", "Undo the last canvas change (Ctrl/Cmd + Z)")}
            >
              <Undo2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              className="command-btn command-btn-icon"
              onClick={onRedoCanvas}
              disabled={!canRedoCanvas}
              aria-label={tr("Rehacer", "Redo")}
              title={tr("Rehacer cambio del canvas (Ctrl/Cmd + Y)", "Redo canvas change (Ctrl/Cmd + Y)")}
            >
              <Redo2 className="h-3.5 w-3.5" />
            </button>
          </>
        )}
        <button
          type="button"
          className={showEdgeLabels ? "command-btn command-btn-active command-btn-icon" : "command-btn command-btn-icon"}
          onClick={onToggleEdgeLabels}
          title={showEdgeLabels ? tr("Ocultar nombres de conexiones", "Hide connection labels") : tr("Mostrar nombres de conexiones", "Show connection labels")}
          aria-label={showEdgeLabels ? tr("Ocultar nombres de conexiones", "Hide connection labels") : tr("Mostrar nombres de conexiones", "Show connection labels")}
          aria-pressed={showEdgeLabels}
        >
          <Tags className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          className="command-btn"
          onClick={onAutoLayout}
          title={tr("Alinear nodos automáticamente", "Automatically align nodes")}
        >
          <GitBranch className="h-3.5 w-3.5" />
          <T es={"Ordenar"} en={"Order"} />
        </button>
      </div>

      {!compactChrome && !isEditingSuperNode && (
        <div className="command-group">
          {runWorkflowVisible && (
            <button
              type="button"
              className="command-btn command-btn-success"
              onClick={onRunWorkflow}
              disabled={runWorkflowPending || !canRunWorkflow}
              title={runWorkflowPending ? tr("Ejecutando flujo completo", "Running full flow") : tr("Ejecutar flujo completo", "Run full flow")}
            >
              {runWorkflowPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5 fill-current" />}
              {runWorkflowPending ? tr("Ejecutando...", "Running...") : tr("Flujo completo", "Full flow")}
            </button>
          )}
        </div>
      )}

      {!compactChrome && !isEditingSuperNode && (
        <CanvasSensorToolbar
          summary={rootSensorSummary}
          status={rootSensorStatus}
          menuOpen={sensorMenuOpen}
          busy={sensorToolbarBusy}
          disabled={sensorToolbarDisabled}
          onMenuOpenChange={onSensorMenuOpenChange}
          onToggleAll={onToggleAllSensors}
        />
      )}

      {isEditingSuperNode && activeSuperNodeId && (
        <div className="command-group">
          <span className="command-chip">
            <Boxes className="h-3.5 w-3.5" />
            {activeSuperNodeLabel}
          </span>
          <button
            type="button"
            className="command-btn command-btn-success"
            onClick={onRunActiveSuperNode}
            disabled={activeSuperNodeRunDisabled}
            title={tr("Ejecuta el super nodo sin volver a correr dependencias anteriores ya exitosas", "Runs the super node without rerunning previously successful dependencies")}
          >
            {activeSuperNodeRunPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
            <T es={"Ejecutar"} en={"Execute"} />
          </button>
          <button
            type="button"
            className="command-btn command-btn-warning"
            onClick={onResetActiveSuperNode}
            disabled={activeSuperNodeResetDisabled}
            title={tr("Borra estado de ejecución y cache del super nodo, sus internos y sus nodos posteriores; no toca anteriores", "Clears execution state and cache for the super node, its internal nodes, and downstream nodes; upstream nodes are unchanged")}
          >
            {activeSuperNodeResetPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />}
            <T es={"Reiniciar"} en={"Reboot"} />
          </button>
          <button
            type="button"
            className="command-btn command-btn-danger"
            onClick={onStopActiveSuperNode}
            disabled={activeSuperNodeStopDisabled}
            title={activeSuperNodeStopTitle}
          >
            {activeSuperNodeStopPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Square className="h-3.5 w-3.5 fill-current" />}
            <T es={"Detener"} en={"Arrest"} />
          </button>
        </div>
      )}

      {selectedNodeCount > 0 && (
        <>
          <div className="command-group">
            <span className="command-chip">
              {selectedNodeCount}
              <span className="hidden sm:inline">{selectedNodesLabel}</span>
            </span>
            {canCreateSuperNode && (
              <button
                type="button"
                className="command-btn"
                onClick={onOpenCreateSuperNodeDialog}
                title={tr("Crear un super nodo con los nodos seleccionados", "Create a super node from the selected nodes")}
              >
                <Boxes className="h-3.5 w-3.5" />
                <T es={"Crear super nodo"} en={"Create super node"} />
              </button>
            )}
            {selectedRootSuperNodeId && (
              <button
                type="button"
                className="command-btn"
                onClick={() => onExtractSuperNodeContents(selectedRootSuperNodeId)}
                title={tr("Elimina el super nodo y devuelve sus nodos internos al canvas principal", "Remove the super node and return its internal nodes to the main canvas")}
              >
                <Boxes className="h-3.5 w-3.5" />
                <T es={"Extraer contenido"} en={"Extract content"} />
              </button>
            )}
            <button
              type="button"
              className="command-btn"
              onClick={onDuplicateSelectedNodes}
              disabled={duplicateSavePending}
              title={selectedNodeCount > 1 ? tr("Duplicar nodos seleccionados", "Duplicate selected nodes") : tr("Duplicar nodo", "Duplicate node")}
            >
              {duplicateSavePending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Copy className="h-3.5 w-3.5" />}
              {selectedNodeCount > 1 ? `Duplicar ${selectedNodeCount}` : "Duplicar"}
            </button>
          </div>
          {hasSelectedRunnableNodes && (
            <div className="command-group">
              <button
                type="button"
                className="command-btn command-btn-success"
                onClick={onRunSelectedAction}
                disabled={selectedActionRunPending}
                title={
                  selectedActionIsMulti
                    ? selectedActionHasValidationIssues
                      ? tr("Hay validaciones pendientes; haz clic para ver el detalle", "There are pending validations; click to see the detail")
                      : tr("Ejecuta solo los nodos seleccionados; dependencias anteriores exitosas quedan congeladas (Ctrl + Enter)", "Run only selected nodes; previous successful dependencies are frozen (Ctrl + Enter)")
                    : selectedActionHasValidationIssues
                      ? tr("Hay validaciones pendientes; haz clic para ver el detalle", "There are pending validations; click to see the detail")
                      : tr("Ejecuta este nodo sin volver a correr anteriores ya exitosos (Ctrl + Enter)", "Run this node without re-running previous successful ones (Ctrl + Enter)")
                }
              >
                {selectedActionRunPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
                {selectedActionIsMulti ? tr("Ejecutar selección", "Execute selection") : tr("Ejecutar", "Execute")}
              </button>
              <button
                type="button"
                className="command-btn command-btn-warning"
                onClick={onResetSelectedAction}
                disabled={selectedActionResetPending}
                title={
                  selectedActionIsMulti
                    ? tr("Borra estado y cache de la selección y sus nodos posteriores; no toca anteriores ni configuración", "Clears state and cache of the selection and its subsequent nodes; does not touch previous or configuration")
                    : tr("Borra estado y cache desde este nodo hacia adelante; no toca anteriores ni configuración", "Clear state and cache from this node forward; does not touch previous or configuration")
                }
              >
                {selectedActionResetPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />}
                <T es={"Reiniciar selección"} en={"Reset selection"} />
              </button>
              <button
                type="button"
                className="command-btn command-btn-danger"
                onClick={onStopSelectedAction}
                disabled={selectedActionStopDisabled}
                title={selectedActionStopTitle}
              >
                {selectedActionStopPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Square className="h-3.5 w-3.5 fill-current" />}
                <T es={"Detener"} en={"Arrest"} />
              </button>
            </div>
          )}
          <div className="command-group">
            <button
              type="button"
              className="command-btn command-btn-danger"
              onClick={onDeleteSelectedNodes}
            >
              <Trash2 className="h-3.5 w-3.5" />
              {deleteSelectedLabel}
            </button>
            <button
              type="button"
              className="command-btn command-btn-icon"
              onClick={onClearSelection}
              title={clearSelectionLabel}
              aria-label={clearSelectionLabel}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </>
      )}

      <div className="command-group">
        <button
          type="button"
          className={showMiniMap ? "command-btn command-btn-active command-btn-icon" : "command-btn command-btn-icon"}
          onClick={onToggleMiniMap}
          title={showMiniMap ? tr("Ocultar mapa de nodos", "Hide node map") : tr("Mostrar mapa de nodos", "Show node map")}
          aria-label={showMiniMap ? tr("Ocultar mapa de nodos", "Hide node map") : tr("Mostrar mapa de nodos", "Show node map")}
        >
          <MapIcon className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
    </ResponsiveCanvasToolbar>
  );
}
