import { T, useTr } from "../../../../lib/i18n";
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Background,
  BackgroundVariant,
  ReactFlow,
  ReactFlowProvider,
  type Edge,
  type Node,
  type NodeTypes,
} from "@xyflow/react";
import { Settings, X } from "lucide-react";

import { WorkflowsApi } from "../../../../lib/api";
import type { WorkflowDetail } from "../../../../lib/types";
import type { CanvasNote } from "../canvasNotes";

type WorkflowPreview = {
  nodes: Node[];
  edges: Edge[];
  canvasNotes: CanvasNote[];
};

interface ReadOnlyWorkflowPreviewProps {
  canvasNoteToNode: (note: CanvasNote, readOnly: boolean) => Node;
  fitViewMaxZoom: number;
  nodeTypes: NodeTypes;
  workflow: WorkflowDetail;
  workflowToFlow: (workflow: WorkflowDetail) => WorkflowPreview;
}

function ReadOnlyWorkflowPreview({
  canvasNoteToNode,
  fitViewMaxZoom,
  nodeTypes,
  workflow,
  workflowToFlow,
}: ReadOnlyWorkflowPreviewProps) {
  const preview = useMemo(() => workflowToFlow(workflow), [workflow, workflowToFlow]);
  const previewNodes = useMemo(
    () => [
      ...preview.nodes,
      ...preview.canvasNotes.map((note) => canvasNoteToNode(note, true)),
    ],
    [canvasNoteToNode, preview],
  );

  return (
    <ReactFlowProvider>
      <div className="h-full min-h-[360px] overflow-hidden rounded-lg border border-line bg-bg-base">
        <ReactFlow
          nodes={previewNodes}
          edges={preview.edges}
          className="dagflow-canvas"
          nodeTypes={nodeTypes}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable={false}
          panOnDrag
          zoomOnScroll
          fitView
          fitViewOptions={{ padding: 0.25, maxZoom: fitViewMaxZoom }}
          maxZoom={2.5}
          defaultEdgeOptions={{
            type: "smoothstep",
            style: { stroke: "rgb(var(--line-strong))", strokeWidth: 2.25 },
          }}
          proOptions={{ hideAttribution: true }}
        >
          <Background
            variant={BackgroundVariant.Dots}
            gap={22}
            size={1.2}
            color="rgb(var(--flow-dot))"
          />
        </ReactFlow>
      </div>
    </ReactFlowProvider>
  );
}

interface SubWorkflowDrawerProps {
  canvasNoteToNode: (note: CanvasNote, readOnly: boolean) => Node;
  fitViewMaxZoom: number;
  node: Node | null;
  nodeTypes: NodeTypes;
  onClose: () => void;
  onConfigure: () => void;
  workflowToFlow: (workflow: WorkflowDetail) => WorkflowPreview;
}

export function SubWorkflowDrawer({
  canvasNoteToNode,
  fitViewMaxZoom,
  node,
  nodeTypes,
  onClose,
  onConfigure,
  workflowToFlow,
}: SubWorkflowDrawerProps) {
  const tr = useTr();
  const data = node?.data as { label?: string; config?: Record<string, unknown> } | undefined;
  const rawWorkflowId = data?.config?.workflow_id;
  const workflowId =
    typeof rawWorkflowId === "number"
      ? rawWorkflowId
      : rawWorkflowId
        ? Number(rawWorkflowId)
        : null;

  const workflow = useQuery({
    queryKey: ["workflow", workflowId, "sub-workflow-preview"],
    queryFn: () => WorkflowsApi.get(workflowId!),
    enabled: Boolean(workflowId),
  });

  if (!node || !data) return null;

  return (
    <div className="fixed inset-y-0 right-0 z-40 flex w-full max-w-[560px] flex-col border-l border-line bg-bg-panel shadow-modal">
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <div>
          <div className="text-sm font-semibold text-ink-primary">{data.label}</div>
          <div className="text-xs text-ink-secondary"><T es={"Vista de solo lectura del subflujo de trabajo"} en={"Read-only view of the subworkflow"} /></div>
        </div>
        <div className="flex items-center gap-2">
          <button className="btn-secondary" onClick={onConfigure}>
            <Settings className="h-4 w-4" />
            <T es={"Configurar"} en={"Set up"} />
          </button>
          <button
            className="rounded-md p-1.5 text-ink-secondary transition-colors hover:bg-bg-hover hover:text-ink-primary"
            onClick={onClose}
            aria-label={tr("Cerrar", "Close")}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
      <div className="flex-1 overflow-y-auto p-4">
        {!workflowId ? (
          <div className="rounded-md border border-line bg-bg-base px-4 py-6 text-center text-sm text-ink-secondary">
            <T es={"Selecciona un workflow en la configuración del nodo."} en={"Select a workflow in the node configuration."} />
          </div>
        ) : workflow.isLoading ? (
          <div className="rounded-xl border border-line bg-bg-panel p-4">
            <div className="mb-3 text-xs font-semibold uppercase tracking-[0.12em] text-ink-muted">
              <T es={"Subflujo de trabajo cargando"} en={"Subworkflow loading"} />
            </div>
            <div className="space-y-3">
              <div className="h-4 w-44 animate-pulse rounded bg-bg-hover" />
              <div className="h-24 animate-pulse rounded-lg bg-bg-hover" />
              <div className="grid grid-cols-3 gap-2">
                <div className="h-10 animate-pulse rounded-lg bg-bg-hover" />
                <div className="h-10 animate-pulse rounded-lg bg-bg-hover" />
                <div className="h-10 animate-pulse rounded-lg bg-bg-hover" />
              </div>
            </div>
          </div>
        ) : workflow.isError ? (
          <div className="rounded-md border border-rose-300 bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-300">
            <T es={"No se pudo cargar el sub-workflow."} en={"The sub-workflow could not be loaded."} />
          </div>
        ) : workflow.data ? (
          <div className="flex h-full flex-col gap-3">
            <div>
              <div className="text-sm font-medium text-ink-primary">
                {workflow.data.name}
              </div>
              {workflow.data.description && (
                <div className="mt-1 text-xs text-ink-secondary">
                  {workflow.data.description}
                </div>
              )}
            </div>
            <ReadOnlyWorkflowPreview
              canvasNoteToNode={canvasNoteToNode}
              fitViewMaxZoom={fitViewMaxZoom}
              nodeTypes={nodeTypes}
              workflow={workflow.data}
              workflowToFlow={workflowToFlow}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}
