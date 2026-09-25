import { T, useTr } from "../../../../lib/i18n";
import {
  BarChart3,
  Boxes,
  Loader2,
  ListFilter,
  Play,
  RotateCcw,
  StickyNote,
  Terminal,
  Trash2,
} from "lucide-react";

import { NOTE_FRAME_COLORS, colorWithAlpha } from "../canvasNotes";
import type { NodeType } from "../../../../lib/types";
import { NodePreviewIcon } from "../nodeActionIcons";

type CanvasMenuPosition = { x: number; y: number };
type NodeMenuState = CanvasMenuPosition & { nodeId: string };
type EdgeMenuState = CanvasMenuPosition & { edgeId: string };
type PaneMenuState = CanvasMenuPosition & { position: { x: number; y: number } };
type EtlPreviewPathKey = "output_path" | "report_path" | null;

interface CanvasContextMenusProps {
  edgeMenu: EdgeMenuState | null;
  nodeMenu: NodeMenuState | null;
  paneMenu: PaneMenuState | null;
  editorReadOnly: boolean;
  isEditingSuperNode: boolean;
  nodeMenuType: NodeType | undefined;
  nodeMenuHasDatasetPreview: boolean;
  nodeMenuDatasetPreviewKey: EtlPreviewPathKey;
  nodeMenuHasTerminalPreview: boolean;
  nodeMenuPreviewKind: string | null;
  nodeMenuRunDisabled: boolean;
  nodeMenuResetDisabled: boolean;
  nodeMenuRunPending: boolean;
  nodeMenuResetPending: boolean;
  deleteEdgeLabel: string;
  deleteNodeLabel: string;
  onDeleteEdge: () => void;
  onOpenEtlPreview: (nodeId: string, pathKey?: EtlPreviewPathKey) => void;
  onOpenSensorPreview: (nodeId: string) => void;
  onOpenLoopEndPreview: (nodeId: string) => void;
  onOpenNodeConsolePreview: (nodeId: string) => void;
  onOpenQualityQueries: (nodeId: string) => void;
  onAddLinkedCanvasNote: (nodeId: string) => void;
  onExtractSuperNodeContents: (nodeId: string) => void;
  onRunNode: (nodeId: string) => void;
  onResetNode: (nodeId: string) => void;
  onDeleteNode: () => void;
  onAddCanvasNote: (position: { x: number; y: number }, frameColor?: string) => void;
}

export function CanvasContextMenus({
  edgeMenu,
  nodeMenu,
  paneMenu,
  editorReadOnly,
  isEditingSuperNode,
  nodeMenuType,
  nodeMenuHasDatasetPreview,
  nodeMenuDatasetPreviewKey,
  nodeMenuHasTerminalPreview,
  nodeMenuPreviewKind,
  nodeMenuRunDisabled,
  nodeMenuResetDisabled,
  nodeMenuRunPending,
  nodeMenuResetPending,
  deleteEdgeLabel,
  deleteNodeLabel,
  onDeleteEdge,
  onOpenEtlPreview,
  onOpenSensorPreview,
  onOpenLoopEndPreview,
  onOpenNodeConsolePreview,
  onOpenQualityQueries,
  onAddLinkedCanvasNote,
  onExtractSuperNodeContents,
  onRunNode,
  onResetNode,
  onDeleteNode,
  onAddCanvasNote,
}: CanvasContextMenusProps) {
  const tr = useTr();
  return (
    <>
      {edgeMenu && !editorReadOnly && (
        <div
          className="pointer-events-auto absolute z-20 min-w-[150px] overflow-hidden rounded-md border border-line bg-bg-panel shadow-modal"
          style={{ left: edgeMenu.x, top: edgeMenu.y }}
        >
          <button
            type="button"
            className="block w-full px-3 py-2 text-left text-xs font-medium text-rose-600 transition-colors hover:bg-rose-500/10 dark:text-rose-400"
            onClick={onDeleteEdge}
          >
            {deleteEdgeLabel}
          </button>
        </div>
      )}

      {nodeMenu && (
        <div
          className="pointer-events-auto absolute z-20 min-w-[238px] overflow-hidden rounded-md border border-line bg-bg-panel shadow-modal"
          style={{ left: nodeMenu.x, top: nodeMenu.y }}
        >
          {!isEditingSuperNode && nodeMenuHasDatasetPreview && (
            <button
              type="button"
              className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-semibold text-ink-primary transition-colors hover:bg-bg-hover"
              onClick={() => onOpenEtlPreview(nodeMenu.nodeId, nodeMenuDatasetPreviewKey)}
            >
              <NodePreviewIcon className="h-3.5 w-3.5 text-brand-500" />
              <T es={"Previsualizar"} en={"Preview"} />
            </button>
          )}
          {!isEditingSuperNode && nodeMenuType === "sensor" && (
            <button
              type="button"
              className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-semibold text-ink-primary transition-colors hover:bg-bg-hover"
              onClick={() => onOpenSensorPreview(nodeMenu.nodeId)}
            >
              <NodePreviewIcon className="h-3.5 w-3.5 text-brand-500" />
              <T es={"Previsualizar"} en={"Preview"} />
            </button>
          )}
          {nodeMenuType === "loop_end" && (
            <button
              type="button"
              className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-semibold text-ink-primary transition-colors hover:bg-bg-hover"
              onClick={() => onOpenLoopEndPreview(nodeMenu.nodeId)}
            >
              <NodePreviewIcon className="h-3.5 w-3.5 text-brand-500" />
              <T es={"Previsualizar iteraciones"} en={"Preview iterations"} />
            </button>
          )}
          {(isEditingSuperNode || nodeMenuHasTerminalPreview) && (
            <button
              type="button"
              className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-semibold text-ink-primary transition-colors hover:bg-bg-hover"
              onClick={() => onOpenNodeConsolePreview(nodeMenu.nodeId)}
            >
              <Terminal className="h-3.5 w-3.5 text-violet-500" />
              <T es={"Previsualizar consola"} en={"Preview console"} />
            </button>
          )}
          {!isEditingSuperNode && nodeMenuPreviewKind === "report" && (
            <button
              type="button"
              className="flex w-full items-center gap-2 border-t border-line px-3 py-2 text-left text-xs font-semibold text-ink-primary transition-colors hover:bg-bg-hover"
              onClick={() => onOpenEtlPreview(nodeMenu.nodeId, "report_path")}
            >
              <BarChart3 className="h-3.5 w-3.5 text-amber-500" />
              <T es={"Reporte"} en={"Report"} />
            </button>
          )}
          {!isEditingSuperNode && nodeMenuType === "data_quality_lz" && (
            <button type="button" className="flex w-full items-center gap-2 border-t border-line px-3 py-2 text-left text-xs font-semibold text-ink-primary transition-colors hover:bg-bg-hover"
              onClick={() => onOpenQualityQueries(nodeMenu.nodeId)}>
              <ListFilter className="h-3.5 w-3.5 text-sky-500" />
              Queries
            </button>
          )}
          {!editorReadOnly && (
            <button
              type="button"
              className="flex w-full items-center gap-2 border-t border-line px-3 py-2 text-left text-xs font-semibold text-ink-primary transition-colors hover:bg-bg-hover"
              onClick={() => onAddLinkedCanvasNote(nodeMenu.nodeId)}
            >
              <StickyNote className="h-3.5 w-3.5 text-amber-500" />
              <T es={"Recuadro vinculado"} en={"Linked frame"} />
            </button>
          )}
          {!editorReadOnly && !isEditingSuperNode && (
            <>
              {nodeMenuType === "super_node" && (
                <button
                  type="button"
                  className="flex w-full items-center gap-2 border-t border-line px-3 py-2 text-left text-xs font-semibold text-ink-primary transition-colors hover:bg-bg-hover"
                  onClick={() => onExtractSuperNodeContents(nodeMenu.nodeId)}
                  title={tr("Elimina el contenedor y devuelve sus nodos internos al canvas principal.", "Remove the container and return its internal nodes to the main canvas.")}
                >
                  <Boxes className="h-3.5 w-3.5 text-amber-600 dark:text-amber-300" />
                  <T es={"Extraer contenido"} en={"Extract content"} />
                </button>
              )}
              {nodeMenuType !== "sparky" && (
                <button
                  type="button"
                  className="flex w-full items-center gap-2 border-t border-line px-3 py-2 text-left text-xs font-semibold text-emerald-700 transition-colors hover:bg-emerald-500/10 dark:text-emerald-300"
                  disabled={nodeMenuRunDisabled}
                  onClick={() => onRunNode(nodeMenu.nodeId)}
                >
                  {nodeMenuRunPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
                  <T es={"Ejecutar"} en={"Execute"} />
                </button>
              )}
              <button
                type="button"
                className="flex w-full items-center gap-2 border-t border-line px-3 py-2 text-left text-xs font-semibold text-amber-700 transition-colors hover:bg-amber-500/10 dark:text-amber-300"
                disabled={nodeMenuResetDisabled}
                onClick={() => onResetNode(nodeMenu.nodeId)}
                title={nodeMenuType === "human_approval"
                  ? tr("Si la aprobación está pendiente, cancela su corrida y limpia el estado para iniciarla de nuevo.", "If approval is pending, cancel its run and clear state so it can start again.")
                  : tr("Borra estado y cache desde este nodo hacia adelante; no toca anteriores", "Clear state and cache from this node forward; upstream nodes are unchanged")}
              >
                {nodeMenuResetPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />}
                <T es={"Reiniciar ejecución"} en={"Restart execution"} />
              </button>
              <button
                type="button"
                className="flex w-full items-center gap-2 border-t border-line px-3 py-2 text-left text-xs font-medium text-rose-600 transition-colors hover:bg-rose-500/10 dark:text-rose-400"
                onClick={onDeleteNode}
              >
                <Trash2 className="h-3.5 w-3.5" />
                {deleteNodeLabel}
              </button>
            </>
          )}
          {!editorReadOnly && isEditingSuperNode && (
            <button
              type="button"
              className="flex w-full items-center gap-2 border-t border-line px-3 py-2 text-left text-xs font-medium text-rose-600 transition-colors hover:bg-rose-500/10 dark:text-rose-400"
              onClick={onDeleteNode}
            >
              <Trash2 className="h-3.5 w-3.5" />
              {deleteNodeLabel}
            </button>
          )}
        </div>
      )}

      {paneMenu && !editorReadOnly && (
        <div
          className="pointer-events-auto absolute z-20 w-[220px] overflow-hidden rounded-md border border-line bg-bg-panel shadow-modal"
          style={{ left: paneMenu.x, top: paneMenu.y }}
        >
          <button
            type="button"
            className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-semibold text-ink-primary transition-colors hover:bg-bg-hover"
            onClick={() => onAddCanvasNote(paneMenu.position)}
          >
            <StickyNote className="h-3.5 w-3.5 text-amber-500" />
            <T es={"Agregar recuadro"} en={"Add box"} />
          </button>
          <div className="border-t border-line px-3 py-2">
            <div className="mb-1 text-[10px] font-black uppercase text-ink-muted"><T es={"Color del marco"} en={"Frame color"} /></div>
            <div className="flex flex-wrap gap-1">
              {NOTE_FRAME_COLORS.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  className="h-5 w-5 rounded-[3px] border shadow-sm transition hover:scale-110"
                  style={{ backgroundColor: item.value, borderColor: colorWithAlpha(item.value, 0.88) }}
                  title={tr(`Agregar recuadro ${item.label}`, `Add box ${item.label}`)}
                  aria-label={tr(`Agregar recuadro ${item.label}`, `Add box ${item.label}`)}
                  onClick={() => onAddCanvasNote(paneMenu.position, item.value)}
                />
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
