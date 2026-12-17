import { useListPreference } from "../../../hooks/useListContext";
import { useWorkspaceScope } from "../../../hooks/useWorkspacePreferences";
import type { CanvasReviewRequest } from "./canvasReviewContext";
import type { ConfigurationTarget } from "../../../lib/resourceConfiguration";
import { T, useTr } from "../../../lib/i18n";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type FormEvent,
  type SetStateAction,
} from "react";
import {
  ReactFlowProvider,
  applyEdgeChanges,
  applyNodeChanges,
  useReactFlow,
  useUpdateNodeInternals,
  useStoreApi,
  type Connection,
  type Edge,
  type Node,
  type NodeChange,
  type EdgeChange,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { nanoid } from "nanoid";
import {
  Activity,
  AlertTriangle,
  ArrowDownAZ,
  ArrowUpAZ,
  BarChart3,
  CheckCircle2,
  Clock3,
  Download,
  GitBranch,
  Loader2,
  Maximize2,
  Minimize2,
  PauseCircle,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { Modal } from "../../../components/Modal";
import { useToast } from "../../../components/Toast";
import { ExecutionStartedModal } from "../../../components/ExecutionStartedModal";
import { useTheme } from "../../../hooks/useTheme";
import { friendlyErrorMessage } from "../../../lib/errors";
import { isWorkflowEditConflict, newestWorkflowRevision, WorkflowRevisionGuard } from "../../../lib/workflowRevision";
import { useLanguage } from "../../../lib/i18n";
import { isTunneledAccess, pollInterval } from "../../../lib/networkProfile";
import { DEVELOPMENT_CONSOLE_KEY, DevelopmentNodesApi, EtlApi, ExecutionsApi, SchedulesApi, SettingsApi, WorkflowPresenceApi, WorkflowsApi } from "../../../lib/api";
import { openExecutionStream, openWorkflowGraphStream } from "../../../lib/stream";
import { formatDate } from "../../../lib/format";
import { formatBogotaDate, parseBogotaDate } from "../../../lib/bogotaTime";
import { executionReturnState } from "../../../lib/executionNavigation";
import { evaluateWorkflowParameters } from "../../../lib/workflowParameters";
import type {
  ApprovalRequest,
  EdgeIn,
  CanvasNoteIn,
  Execution,
  ExecutionDetail,
  ExecutionStatus,
  EtlNodeRuntimeState,
  EtlRuntimeState,
  DatasetTransformResult,
  EtlSchema,
  NodeIn,
  NodeExecution,
  NodeVisualStatus,
  NodeType,
  PresenceMode,
  PresenceUser,
  Schedule,
  WorkflowDetail,
  WorkflowSensor,
  WorkflowSensorOutput,
  WorkflowSensorSummary,
} from "../../../lib/types";
import { DEFAULT_CONFIG, DEVELOPMENT_PALETTE_GROUP, NODE_META, PALETTE_GROUPS } from "./nodeTypes";
import { developmentRevisions } from "./developmentPalette";
import { validateFlowGraph, type GraphIssue } from "./graphValidation";
import { CONFIGURATION_ISSUE_CODES, NODE_VISUAL_ISSUE_IGNORE_CODES } from "./graphIssueCategories";
import type {
  EtlAttachmentOption,
  EtlDatasetOption,
  NodeFormState,
  SensorControlTargetOption,
  SensorOutputParameterOption,
} from "./NodeConfigModal";
import type { CanvasResourceSummary } from "./canvasResourceTypes";
import { etlSourcesForSelection, inferEtlSchemas } from "./etlSchema";
import { CanvasCommandToolbar } from "./components/CanvasCommandToolbar";
import { CanvasAutoSaveStatus, type AutoSaveStatus } from "./components/CanvasAutoSaveStatus";
import { CanvasContextMenus } from "./components/CanvasContextMenus";
import { QualityQueriesDialog } from "./components/QualityQueriesDialog";
import { LoopEndPreviewModal } from "./components/LoopEndPreviewModal";
import { CanvasFlowSurface, FLOW_NODE_TYPES } from "./components/CanvasFlowSurface";
import { CanvasExecutionView } from "./components/CanvasExecutionView";
import type { CanvasRunSummary } from "./components/CanvasExecutionPicker";
import {
  FlowMissionControl,
  type FlowMissionExecutionOption,
} from "./components/FlowMissionControl";
import { CanvasPalette } from "./components/CanvasPalette";
import { NodeConsolePreviewModal } from "./components/NodeConsolePreviewModal";
import { PresencePill } from "./components/PresencePill";
import { cleanEdgeData, SMART_EDGE_TYPE, STEP_EDGE_TYPE, STRAIGHT_EDGE_TYPE } from "./components/SmartStepEdge";
import { SubWorkflowDrawer } from "./components/SubWorkflowDrawer";
import {
  CANVAS_FIT_VIEW_MAX_ZOOM,
  COMPACT_NODE_HEIGHT,
  COMPACT_NODE_WIDTH,
  DEFAULT_NODE_HEIGHT,
  DEFAULT_NODE_WIDTH,
  MAX_CANVAS_HISTORY,
  canvasNoteCenterInsideSelection,
  cloneCanvasSnapshot,
  cloneCanvasSnapshotWithNotes,
  flowBoundsFromSelectionRect,
  makeCanvasNoteId,
  nodeVisualSize,
  selectionBounds,
  type CanvasNoteGroupDrag,
  type FlowSnapshot,
  type TrackedSelectionRect,
} from "./canvasGeometry";
import { CanvasStateNotice } from "./components/CanvasStateNotice";
import {
  DEFAULT_NOTE_BACKGROUND,
  DEFAULT_NOTE_HEIGHT,
  DEFAULT_NOTE_TEXT_COLOR,
  DEFAULT_NOTE_WIDTH,
  applyCanvasNoteChanges,
  canvasNoteFromPayload,
  canvasNoteToPayload,
  isCanvasNoteNodeId,
  nodeChangeId,
  normalizeCanvasNote,
  normalizeNoteFrameColor,
  type CanvasNote,
} from "./canvasNotes";
import { canvasNoteToReactFlowNode } from "./canvasNoteReactFlow";
import {
  ETL_DATA_SOURCE_NODE_TYPES,
  isEtlNodeType,
  nodeHasTerminalPreview,
  nodePreviewKind,
} from "./nodeContracts";
import {
  acceptsEtlDatasetInput,
  clearCanvasNodeRuntimeData,
  cloneConfig,
  etlRuntimeHasReadyOutput,
  isDatasetProducerNodeType,
  resetEtlRuntimeNodeState,
  runtimeConfigurationSignature,
  shouldPreserveResolvedNodeDuringManualLaunch,
} from "./flowRuntimeState";
import { useNodeConsolePreviewController } from "./useNodeConsolePreviewController";
import { useCanvasResourceController } from "./useCanvasResourceController";
import { useCanvasUnsavedExitGuard } from "./useCanvasUnsavedExitGuard";
import { useExecutionClockTick } from "./useExecutionClockTick";
import { useSuperNodeNameAutofocus } from "./useCanvasFocusEffects";
import { useCanvasRuntimeNodes } from "./useCanvasRuntimeNodes";
import { useCanvasChromeController } from "./useCanvasChromeController";
import { useEtlPreviewController, type EtlPreviewPathKey } from "./useEtlPreviewController";
import { useSensorPreviewController } from "./useSensorPreviewController";
import { normalizeSensorOutputMode, TABLE_CONDITION } from "./nodeConfig/sensorLoopConfig";
import {
  formatResourceBytes,
  formatResourceCpuLoad,
  formatResourceNumber,
  formatResourceSeconds,
  knownNodeType,
  resourcePercent,
} from "./resourceFormatters";
import {
  branchAwareRunUntilNodeKeys,
  datasetInputResetRootsForEdgeChange,
  downstreamAffectedNodeKeys,
  downstreamNodeKeys,
  emailAttachmentRuntimePath,
  graphErrorsForScope,
  graphIssueActionMessage,
  layoutFlowNodes,
  nodeMayProduceEmailAttachment,
  scopedActiveRunNodeKeys,
  upstreamNodeKeys,
  upstreamPipelineNodeKeys,
  sensorOutputParametersForTarget,
} from "./flowGraphAlgorithms";
import type { SfNodeData } from "./flowEditorTypes";
import {
  cloneDefaultConfig,
  normalizeNodeConfigForEdit,
  remapNodeReferences,
} from "./flowNodeConfig";
import { makeCanvasNodeId, makeSessionId, makeUniqueCanvasNodeId, patchPersistedNodeIds } from "./flowNodeIdentity";
import {
  copySelectedGraphElements,
  duplicateSelectedGraphElements,
  pasteGraphClipboardElements,
  type DuplicatedGraphElements,
  type FlowGraphClipboard,
} from "./flowGraphDuplication";
import { normalizeUnionTargetEdges, unionHandleSignatureForNodes } from "./flowUnionEdges";
import { canInsertExistingNodeOnEdge, canInsertPaletteNodeOnEdge, insertExistingNodeOnEdge, insertPaletteNodeOnEdge, insertionEdgeAtClientPoint } from "./edgeInsertion";
import { connectFlowNodes } from "./flowConnections";
import { canQuickConnectNewNode, quickConnectContext, quickConnectExistingNodes, quickPortConnection, type QuickConnectChoice, type QuickConnectPort } from "./quickConnect";
import { compactAfterNodeDeletion, planNodeDeletion } from "./nodeDeletion";
import {
  applyNodeFormStateToFlowNode,
  canvasNotesSignature,
  flowToPayload,
  graphPayloadRequiresPersistence,
  graphPayloadToFlow,
  graphSignature,
  graphStructureSignature,
  workflowToFlow,
} from "./flowSerialization";
import {
  hydrateMissingEtlDatasetInputs,
  patchEtlConnectionConfig,
  patchLoopStartDatasetConfig,
  resetEtlConfigsForSchemaChange,
  resolveEtlDatasetSources,
  targetHandleForEtlEdge,
} from "./etlConnectionGraph";
import {
  conditionForFlowEdge,
  edgeIdFromPayload,
  canSetEdgeConditionInBulk,
  edgeLabelPropsForSource,
  edgePathOptions,
  edgeRoutingOptions,
  nextEdgeConditionForClick,
  sourceHandleForEdge,
  styleForCondition,
} from "./flowEdgeVisuals";
import {
  ACTIVE_EXECUTION_NODE_STATUSES,
  EXECUTION_ROUTE_NODE_STATUSES,
  edgeBelongsToFocusedSelection,
  lineageEdgeIds,
} from "./canvasEdgeDensity";
import {
  LIVE_EXECUTION_STATUSES,
  SENSOR_DISABLED_RETURN_CODE,
  SENSOR_EXECUTION_NOTICE_MS,
  SENSOR_WAITING_RETURN_CODE,
  createOptimisticQueuedNodeExecution,
  createStreamedExecutionDetail,
  concurrentExecutionMissionSummary,
  debugLiveNodeEvent,
  durationMs,
  executionInvalidatedByRuntimeReset,
  executionMatchesCurrentWorkflowGraph,
  finiteDurationMs,
  flowNodeStopwatchKey,
  isRecentExecutionActivity,
  isSensorTriggeredExecution,
  isTerminalExecutionStatus,
  mergeNodeExecutions,
  nodeExecutionProgress,
  normalizedNodeProgress,
  preferNewestTerminalNodeExecution,
  reconcileAuthoritativeTerminalExecution,
  resolvedLiveNodeDurationMs,
  sensorVisualStatusFromSummary,
  timestampMs,
  upsertNodeExecution,
  type CanvasExecutionState,
  type FlowNodeStopwatch,
} from "./executionState";
import {
  collectConcurrentFlowExecutionIds,
  launchTargetsArePending,
  mergeActiveFlowExecutionNodeByKey,
  newestExecutionId,
  reconcileCausalNodeExecutionStates,
  mergeFlowExecutionNodeByKey,
  mergeRenderableFlowExecutionDetails,
  manualLaunchPreparingNodeKeys,
  resolveCurrentExecutionPendingNodeKeys,
  resolveCurrentExecutionScopeNodeKeys,
} from "./flowExecutionSelectors";

const NodeConfigModal = lazy(() =>
  import("./NodeConfigModal").then((module) => ({ default: module.NodeConfigModal })),
);
const CanvasResourceManagerModal = lazy(() =>
  import("./components/CanvasResourceManagerModal").then((module) => ({ default: module.CanvasResourceManagerModal })),
);
const SensorPreviewModal = lazy(() =>
  import("./components/SensorPreviewModal").then((module) => ({ default: module.SensorPreviewModal })),
);
const EtlPreviewModal = lazy(() =>
  import("./components/EtlPreviewModal").then((module) => ({ default: module.EtlPreviewModal })),
);
const CreateSuperNodeModal = lazy(() =>
  import("./components/CreateSuperNodeModal").then((module) => ({ default: module.CreateSuperNodeModal })),
);

const PALETTE_GROUP_HELP: Record<string, string> = {
  python_data: "Proyectos, scripts, consultas y jobs operativos.",
  etl: "Lectura, transformación, calidad, combinación y salidas de datos.",
  control: "Ramas, esperas, sensores y disparadores.",
  notifications: "Mensajes y avisos hacia usuarios o equipos.",
  integrations: "Acciones externas y servicios conectados.",
  system: "Comandos y tareas del sistema.",
};

const ETL_PREVIEW_PAGE_SIZE = 500;
function formatMissionDuration(value: number | null): string {
  if (value === null || !Number.isFinite(value) || value < 0) return "00:00";
  const totalSeconds = Math.floor(value / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return hours > 0
    ? `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`
    : `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function isTypingTarget(target: EventTarget | null): boolean {
  const element = target instanceof HTMLElement ? target : null;
  return (
    element?.closest(
      "input, textarea, select, [contenteditable='true'], [role='textbox'], .cm-editor, .monaco-editor",
    ) !== null
  );
}

function findOpenPaletteNodePosition(anchor: { x: number; y: number }, existingNodes: Node[]): { x: number; y: number } {
  const horizontalStep = DEFAULT_NODE_WIDTH + 28;
  const verticalStep = DEFAULT_NODE_HEIGHT + 28;
  const clearance = 16;
  const offsets: Array<[number, number]> = [[0, 0]];

  for (let ring = 1; ring <= 4; ring += 1) {
    for (let x = -ring; x <= ring; x += 1) {
      offsets.push([x, -ring], [x, ring]);
    }
    for (let y = -ring + 1; y < ring; y += 1) {
      offsets.push([-ring, y], [ring, y]);
    }
  }

  for (const [column, row] of offsets) {
    const candidate = {
      x: anchor.x + column * horizontalStep,
      y: anchor.y + row * verticalStep,
    };
    const overlaps = existingNodes.some((node) => {
      const size = nodeVisualSize(node);
      return (
        candidate.x < node.position.x + size.width + clearance &&
        candidate.x + DEFAULT_NODE_WIDTH + clearance > node.position.x &&
        candidate.y < node.position.y + size.height + clearance &&
        candidate.y + DEFAULT_NODE_HEIGHT + clearance > node.position.y
      );
    });
    if (!overlaps) return candidate;
  }

  return {
    x: anchor.x + horizontalStep * 5,
    y: anchor.y,
  };
}

interface CanvasClipboardState {
  graph: FlowGraphClipboard;
  pasteCount: number;
}

type DraftSaved = (workflow: WorkflowDetail) => void;

function FlowEditorInner({
  workflow,
  onDraftSaved,
  active = true,
  readOnly = false,
  onRunWorkflow,
  runWorkflowPending = false,
  runWorkflowPreparing = false,
  canRunWorkflow = true,
  compactChrome = false,
  activeExecutionId = null,
  canvasView = "design",
  resourceManagerOpen: controlledResourceManagerOpen,
  onResourceManagerOpenChange,
  onCanvasResourceSummaryChange,
  configurationTarget,
  reviewRequest,
  onReviewExecution,
  onShowDesign,
}: {
  workflow: WorkflowDetail;
  onDraftSaved?: DraftSaved;
  active?: boolean;
  readOnly?: boolean;
  onRunWorkflow?: () => void;
  runWorkflowPending?: boolean;
  runWorkflowPreparing?: boolean;
  canRunWorkflow?: boolean;
  compactChrome?: boolean;
  activeExecutionId?: number | null;
  canvasView?: "design" | "execution";
  resourceManagerOpen?: boolean;
  onResourceManagerOpenChange?: (open: boolean) => void;
  onCanvasResourceSummaryChange?: (summary: CanvasResourceSummary) => void;
  configurationTarget?: ConfigurationTarget;
  reviewRequest?: CanvasReviewRequest | null;
  onReviewExecution?: (request: CanvasReviewRequest) => void;
  onShowDesign?: () => void;
}) {
  const tr = useTr();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const { t, language } = useLanguage();
  const { theme } = useTheme();
  const tunneledAccess = isTunneledAccess();
  const enableLiveCollaboration = false;
  const userSettings = useQuery({
    queryKey: ["settings", "me"],
    queryFn: SettingsApi.me,
    staleTime: 60_000,
  });
  const initial = useMemo(() => workflowToFlow(workflow), [workflow]);
  const [nodes, setNodes] = useState<Node[]>(initial.nodes);
  const [edges, setEdges] = useState<Edge[]>(initial.edges);
  const [canvasNotes, setCanvasNotes] = useState<CanvasNote[]>(initial.canvasNotes);
  const [editingNodeId, setEditingNodeId] = useState<string | null>(null);
  const [subWorkflowPreviewNodeId, setSubWorkflowPreviewNodeId] = useState<string | null>(null);
  const [activeSuperNodeId, setActiveSuperNodeId] = useState<string | null>(null);
  const [superNodeNodes, setSuperNodeNodes] = useState<Node[]>([]);
  const [superNodeEdges, setSuperNodeEdges] = useState<Edge[]>([]);
  const [superNodeNotes, setSuperNodeNotes] = useState<CanvasNote[]>([]);
  const canvasNodesRaw = activeSuperNodeId ? superNodeNodes : nodes;
  const canvasEdgesRaw = activeSuperNodeId ? superNodeEdges : edges;
  const [superNodeNameDraft, setSuperNodeNameDraft] = useState("");
  const [superNodeCreateSelectionIds, setSuperNodeCreateSelectionIds] = useState<string[]>([]);
  const canvasSettings = userSettings.data?.settings.canvas;
  const {
    activePaletteGroupId,
    immersiveMode,
    isCanvasFullscreen,
    paletteCollapsed,
    paletteSearch,
    resourceManagerOpen,
    sensorMenuOpen,
    sensorNoticeCollapsed,
    setActivePaletteGroupId,
    setIsCanvasFullscreen,
    setPaletteCollapsed,
    setPaletteSearch,
    setResourceManagerOpen,
    setSensorMenuOpen,
    setSensorNoticeCollapsedPersisted,
    setShowMiniMap,
    setShowEdgeLabelsPersisted,
    showEdgeLabels,
    showMiniMap,
  } = useCanvasChromeController({
    controlledResourceManagerOpen,
    defaultPaletteGroupId: PALETTE_GROUPS[0]?.id ?? "python_data",
    onResourceManagerOpenChange,
    persistedMiniMapVisible: canvasSettings?.show_minimap,
    workflowId: workflow.id,
  });
  const [sensorToggleLoadingKeys, setSensorToggleLoadingKeys] = useState<Set<string>>(() => new Set());
  const [sensorToggleErrors, setSensorToggleErrors] = useState<Record<string, string>>({});
  const [humanApprovalDecisionByNode, setHumanApprovalDecisionByNode] = useState<
    Record<string, "approve" | "reject">
  >({});
  const [dirty, setDirty] = useState(false);
  const [structureDirty, setStructureDirty] = useState(false);
  const [notesDirty, setNotesDirty] = useState(false);
  const [duplicateSavePending, setDuplicateSavePending] = useState(false);
  const [edgeMenu, setEdgeMenu] = useState<{ edgeId: string; x: number; y: number } | null>(null);
  const [nodeMenu, setNodeMenu] = useState<{ nodeId: string; x: number; y: number } | null>(null);
  const [pendingNodeDeletion, setPendingNodeDeletion] = useState<{
    nodeIds: string[];
    edgeIds: string[];
    scopeId: string | null;
  } | null>(null);
  const [qualityQueriesNodeId, setQualityQueriesNodeId] = useState<string | null>(null);
  const [loopEndPreviewNodeId, setLoopEndPreviewNodeId] = useState<string | null>(null);
  const [paneMenu, setPaneMenu] = useState<{ x: number; y: number; position: { x: number; y: number } } | null>(null);
  const [hoveredCanvasNodeId, setHoveredCanvasNodeId] = useState<string | null>(null);
  const [paletteInsertionEdgeId, setPaletteInsertionEdgeId] = useState<string | null>(null);
  const [showIncompleteSaveWarning, setShowIncompleteSaveWarning] = useState(false);
  const [pendingNavigationPath, setPendingNavigationPath] = useState<string | null>(null);
  const [presenceUsers, setPresenceUsers] = useState<PresenceUser[]>([]);
  const [autoSaveStatus, setAutoSaveStatus] = useState<AutoSaveStatus>("idle");
  const [autoSaveError, setAutoSaveError] = useState<string | null>(null);
  const [hasEditConflict, setHasEditConflict] = useState(false);
  const [editConflictOpen, setEditConflictOpen] = useState(false);
  const editConflictShownRef = useRef(false);
  const revisionGuardRef = useRef(new WorkflowRevisionGuard(workflow.graph_revision ?? 0));
  const lastRemoteGraphRevisionRef = useRef(workflow.graph_revision ?? 0);
  const paletteAutoCollapsedRef = useRef(false);
  const paletteOverviewOverrideRef = useRef(false);
  const lastCanvasViewLevelRef = useRef<"overview" | "work" | "detail">("work");
  const [canvasHistoryVersion, setCanvasHistoryVersion] = useState(0);
  const [startedExecution, setStartedExecution] = useState<Execution | null>(null);
  const [localFlowExecutionId, setLocalFlowExecutionId] = useState<number | null>(null);
  const [localFlowExecutionIds, setLocalFlowExecutionIds] = useState<Set<number>>(
    () => new Set(),
  );
  const [handoffFlowExecutionDetails, setHandoffFlowExecutionDetails] = useState<
    Record<number, ExecutionDetail>
  >({});
  const [localRunLaunchPending, setLocalRunLaunchPending] = useState(false);
  const [localRunLaunchNodeKeys, setLocalRunLaunchNodeKeys] = useState<Set<string>>(() => new Set());
  const [localRunPreparingNodeKeys, setLocalRunPreparingNodeKeys] = useState<Set<string>>(
    () => new Set(),
  );
  const localRunLaunchRequestCountRef = useRef(0);
  const [terminalNodeExecutionsByKey, setTerminalNodeExecutionsByKey] = useState<Record<string, NodeExecution>>({});
  const [runtimeResetFloorByNodeKey, setRuntimeResetFloorByNodeKey] = useState<Record<string, number>>({});
  // Reset is a hard causal boundary. Keep an eagerly-updated mirror because
  // an SSE callback or a terminal-query effect can run before React commits
  // the state update and otherwise resurrect a row from the previous run for
  // one frame.
  const runtimeResetFloorByNodeKeyRef = useRef<Record<string, number>>({});
  const [localRuntimeResetNodeKeys, setLocalRuntimeResetNodeKeys] = useState<Set<string>>(
    () => new Set(),
  );
  const [deferredRuntimeResetNodeKeys, setDeferredRuntimeResetNodeKeys] = useState<Set<string>>(
    () => new Set(),
  );
  const deferredRuntimeResetInFlightRef = useRef(false);
  const [presenceMode, setPresenceMode] = useState<PresenceMode | null>(
    readOnly ? "viewing" : null,
  );
  const wrapperRef = useRef<HTMLDivElement>(null);
  const paletteDragTypeRef = useRef<NodeType | null>(null);
  const paletteLastHoverRef = useRef<{ edgeId: string | null; x: number; y: number } | null>(null);
  const paletteDropHandledRef = useRef(false);
  const pendingPaletteDropRef = useRef<{ cancelled: boolean } | null>(null);
  const nodeInsertionHoverRef = useRef<{ edgeId: string; pointerX: number; pointerY: number } | null>(null);
  const sessionIdRef = useRef<string>(makeSessionId());
  const graphBroadcastReadyRef = useRef(false);
  const lastRemoteGraphSignatureRef = useRef<string | null>(null);
  const lastBroadcastGraphSignatureRef = useRef<string | null>(null);
  const lastUnionInternalsSignatureRef = useRef<string | null>(null);
  const autoSaveTimeoutRef = useRef<number | null>(null);
  const noteAutoSaveTimeoutRef = useRef<number | null>(null);
  const autoSaveInFlightRef = useRef(false);
  const autoSaveQueuedRef = useRef(false);
  const noteSaveInFlightRef = useRef(false);
  const noteSaveQueuedRef = useRef(false);
  const nodeDragActiveRef = useRef(false);
  const nodeDragStartSnapshotRef = useRef<FlowSnapshot | null>(null);
  const canvasNoteGroupDragRef = useRef<CanvasNoteGroupDrag | null>(null);
  const undoStackRef = useRef<FlowSnapshot[]>([]);
  const redoStackRef = useRef<FlowSnapshot[]>([]);
  const restoringHistoryRef = useRef(false);
  const structureTouchedRef = useRef(false);
  const loadedWorkflowIdRef = useRef(workflow.id);
  const savedGraphSignatureRef = useRef<string>(
    graphSignature(flowToPayload(initial.nodes, initial.edges, initial.canvasNotes)),
  );
  const savedGraphStructureSignatureRef = useRef<string>(
    graphStructureSignature(flowToPayload(initial.nodes, initial.edges, initial.canvasNotes)),
  );
  const savedCanvasNotesSignatureRef = useRef<string>(
    canvasNotesSignature(flowToPayload(initial.nodes, initial.edges, initial.canvasNotes).canvas_notes),
  );
  const nodesRef = useRef<Node[]>(initial.nodes);
  const edgesRef = useRef<Edge[]>(initial.edges);
  const canvasNotesRef = useRef<CanvasNote[]>(initial.canvasNotes);
  const superNodeNodesRef = useRef<Node[]>([]);
  const superNodeEdgesRef = useRef<Edge[]>([]);
  const superNodeNotesRef = useRef<CanvasNote[]>([]);
  const canvasClipboardRef = useRef<CanvasClipboardState | null>(null);
  const superNodeNameInputRef = useRef<HTMLInputElement>(null);
  const { screenToFlowPosition, fitView } = useReactFlow();
  const updateNodeInternals = useUpdateNodeInternals();
  const reactFlowStore = useStoreApi<Node, Edge>();
  const selectionRectRef = useRef<TrackedSelectionRect | null>(null);
  const editorReadOnly = readOnly;
  const savedDraftRef = useRef<WorkflowDetail | null>(null);
  const draftDiscardedRef = useRef(false);
  const isDraft = Boolean(onDraftSaved);
  const showGrid = canvasSettings?.show_grid ?? true;
  const etlPreviewPageSize = Math.min(
    ETL_PREVIEW_PAGE_SIZE,
    Math.max(50, Number(userSettings.data?.settings.etl.preview_rows ?? ETL_PREVIEW_PAGE_SIZE)),
  );
  const {
    close: closeEtlPreview,
    modalContext: etlPreviewModalContext,
    open: openManagedEtlPreview,
    resetInteractiveState: resetEtlPreviewState,
  } = useEtlPreviewController({
    workflowId: workflow.id,
    nodes: canvasNodesRaw,
    pageSize: etlPreviewPageSize,
  });
  const {
    modalContext: sensorPreviewModalContext,
    open: openManagedSensorPreview,
  } = useSensorPreviewController({
    workflowId: workflow.id,
    nodes,
  });
  const defaultEdgeType =
    canvasSettings?.connection_style === "straight"
      ? STRAIGHT_EDGE_TYPE
      : canvasSettings?.connection_style === "step"
        ? STEP_EDGE_TYPE
        : SMART_EDGE_TYPE;
  const activeSuperNode = useMemo(
    () => nodes.find((node) => node.id === activeSuperNodeId) ?? null,
    [activeSuperNodeId, nodes],
  );

  useEffect(() => {
    return reactFlowStore.subscribe((state) => {
      const selection = state.userSelectionRect;
      if (!selection || selection.width <= 0 || selection.height <= 0) return;
      selectionRectRef.current = {
        ...selection,
        transform: [...state.transform] as [number, number, number],
      };
    });
  }, [reactFlowStore]);

  const isEditingSuperNode = Boolean(activeSuperNodeId);
  const showExecutionCanvas = !isDraft && canvasView === "execution";
  const workspaceScope = useWorkspaceScope();
  const [selectedCanvasExecution, setSelectedCanvasExecution] = useListPreference<CanvasRunSummary | null>(
    `canvas-review-run.${workflow.id}`, null,
  );
  const [designContext, setDesignContext] = useListPreference<{ superNodeKey: string | null; selected: string[] } | null>(
    `canvas-design-context.${workflow.id}`, null,
  );
  const [restoredDesignScope, setRestoredDesignScope] = useState<string | null>(null);
  const [lastCanvasLaunch, setLastCanvasLaunch] = useState<CanvasReviewRequest | null>(null);
  const selectCanvasExecution = useCallback((run: CanvasRunSummary | null) => {
    setSelectedCanvasExecution(run && { id: run.id, created_at: run.created_at, started_at: run.started_at });
  }, [setSelectedCanvasExecution]);
  useEffect(() => {
    if (reviewRequest) selectCanvasExecution(reviewRequest.run);
  }, [reviewRequest, selectCanvasExecution]);
  const unionInternalsSignature = useMemo(
    () => unionHandleSignatureForNodes(isEditingSuperNode ? superNodeNodes : nodes),
    [isEditingSuperNode, nodes, superNodeNodes],
  );

  useEffect(() => {
    const scopedSignature = `${isEditingSuperNode ? "super" : "root"}:${unionInternalsSignature}`;
    if (lastUnionInternalsSignatureRef.current === scopedSignature) return;
    lastUnionInternalsSignatureRef.current = scopedSignature;
    const unionNodeIds = unionInternalsSignature
      .split("|")
      .map((entry) => entry.split(":")[0])
      .filter(Boolean);
    if (unionNodeIds.length === 0) return;
    unionNodeIds.forEach((nodeId) => updateNodeInternals(nodeId));
    window.requestAnimationFrame(() => {
      unionNodeIds.forEach((nodeId) => updateNodeInternals(nodeId));
    });
  }, [isEditingSuperNode, unionInternalsSignature, updateNodeInternals]);

  const markStructureDirty = useCallback(() => {
    structureTouchedRef.current = true;
    if (autoSaveInFlightRef.current || noteSaveInFlightRef.current) {
      autoSaveQueuedRef.current = true;
    }
    setStructureDirty(true);
    setDirty(true);
  }, []);

  const markNotesDirty = useCallback(() => {
    if (autoSaveInFlightRef.current || noteSaveInFlightRef.current) {
      noteSaveQueuedRef.current = true;
    }
    setNotesDirty(true);
    setDirty(true);
  }, []);

  const structureDirtyFromPayload = useCallback((payload: ReturnType<typeof flowToPayload>) => {
    const structureChanged = graphStructureSignature(payload) !== savedGraphStructureSignatureRef.current;
    if (!structureChanged) {
      structureTouchedRef.current = false;
      autoSaveQueuedRef.current = false;
      return false;
    }
    return structureTouchedRef.current;
  }, []);

  const syncPersistedNodeIdsFromWorkflow = useCallback((savedWorkflow: WorkflowDetail) => {
    // Reentering within the bootstrap's staleTime must not restore an older
    // configuration after this acknowledged write. Refetch only on demand.
    void qc.invalidateQueries({ queryKey: ["workflow-editor-bootstrap", savedWorkflow.id], refetchType: "none" });
    setNodes((current) => {
      const patched = patchPersistedNodeIds(current, savedWorkflow);
      if (patched.changed) nodesRef.current = patched.nodes;
      return patched.nodes;
    });
  }, [qc]);

  const handleEditConflict = useCallback((error: unknown, workflowId: number) => {
    if (loadedWorkflowIdRef.current !== workflowId) return;
    if (!isWorkflowEditConflict(error)) return;
    revisionGuardRef.current.onConflict();
    if (autoSaveTimeoutRef.current !== null) window.clearTimeout(autoSaveTimeoutRef.current);
    if (noteAutoSaveTimeoutRef.current !== null) window.clearTimeout(noteAutoSaveTimeoutRef.current);
    autoSaveTimeoutRef.current = null;
    noteAutoSaveTimeoutRef.current = null;
    autoSaveQueuedRef.current = false;
    noteSaveQueuedRef.current = false;
    setHasEditConflict(true);
    setDirty(true);
    if (!editConflictShownRef.current) {
      editConflictShownRef.current = true;
      setEditConflictOpen(true);
    }
  }, []);

  const saveEditorGraph = useCallback(async (payload: ReturnType<typeof flowToPayload>) => {
    if (isDraft && !savedDraftRef.current) {
      const created = await WorkflowsApi.createWithGraph(payload);
      savedDraftRef.current = created;
      revisionGuardRef.current.onSaved(created);
      qc.invalidateQueries({ queryKey: ["workflows"] });
      qc.invalidateQueries({ queryKey: ["dashboard-bootstrap"] });
      return created;
    }
    try {
      const saved = await WorkflowsApi.saveGraph(savedDraftRef.current?.id ?? workflow.id, payload, revisionGuardRef.current);
      qc.setQueryData<WorkflowDetail>(["workflow", saved.id], (current) => newestWorkflowRevision(current, saved));
      if (isDraft) savedDraftRef.current = saved;
      return saved;
    } catch (error) {
      handleEditConflict(error, workflow.id);
      throw error;
    }
  }, [handleEditConflict, isDraft, qc, workflow.id]);

  const bumpCanvasHistory = useCallback(() => {
    setCanvasHistoryVersion((version) => version + 1);
  }, []);

  const canvasSnapshotSignature = useCallback((snapshot: FlowSnapshot) => {
    return graphSignature(flowToPayload(snapshot.nodes, snapshot.edges, snapshot.canvasNotes));
  }, []);

  const clearCanvasHistory = useCallback(() => {
    undoStackRef.current = [];
    redoStackRef.current = [];
    bumpCanvasHistory();
  }, [bumpCanvasHistory]);

  const captureCanvasHistory = useCallback(
    (snapshot = cloneCanvasSnapshot(nodesRef.current, edgesRef.current, canvasNotesRef.current)) => {
      if (editorReadOnly || restoringHistoryRef.current) return;
      const signature = canvasSnapshotSignature(snapshot);
      const last = undoStackRef.current[undoStackRef.current.length - 1];
      if (last && canvasSnapshotSignature(last) === signature) return;
      undoStackRef.current = [...undoStackRef.current, snapshot].slice(-MAX_CANVAS_HISTORY);
      redoStackRef.current = [];
      bumpCanvasHistory();
    },
    [bumpCanvasHistory, canvasSnapshotSignature, editorReadOnly],
  );

  const restoreCanvasSnapshot = useCallback((snapshot: FlowSnapshot) => {
    restoringHistoryRef.current = true;
    nodesRef.current = snapshot.nodes;
    edgesRef.current = snapshot.edges;
    canvasNotesRef.current = snapshot.canvasNotes;
    setNodes(snapshot.nodes);
    setEdges(snapshot.edges);
    setCanvasNotes(snapshot.canvasNotes);
    setEditingNodeId((current) =>
      current && snapshot.nodes.some((node) => node.id === current) ? current : null,
    );
    setSubWorkflowPreviewNodeId((current) =>
      current && snapshot.nodes.some((node) => node.id === current) ? current : null,
    );
    setActiveSuperNodeId((current) =>
      current && snapshot.nodes.some((node) => node.id === current) ? current : null,
    );
    setNodeMenu(null);
    setEdgeMenu(null);
    setPaneMenu(null);
    markStructureDirty();
    window.setTimeout(() => {
      restoringHistoryRef.current = false;
    }, 0);
  }, [markStructureDirty]);

  const undoCanvas = useCallback(() => {
    if (editorReadOnly || activeSuperNodeId) return;
    const previous = undoStackRef.current.pop();
    if (!previous) return;
    redoStackRef.current = [
      ...redoStackRef.current,
      cloneCanvasSnapshot(nodesRef.current, edgesRef.current, canvasNotesRef.current),
    ].slice(-MAX_CANVAS_HISTORY);
    restoreCanvasSnapshot(previous);
    bumpCanvasHistory();
  }, [activeSuperNodeId, bumpCanvasHistory, editorReadOnly, restoreCanvasSnapshot]);

  const redoCanvas = useCallback(() => {
    if (editorReadOnly || activeSuperNodeId) return;
    const next = redoStackRef.current.pop();
    if (!next) return;
    undoStackRef.current = [
      ...undoStackRef.current,
      cloneCanvasSnapshot(nodesRef.current, edgesRef.current, canvasNotesRef.current),
    ].slice(-MAX_CANVAS_HISTORY);
    restoreCanvasSnapshot(next);
    bumpCanvasHistory();
  }, [activeSuperNodeId, bumpCanvasHistory, editorReadOnly, restoreCanvasSnapshot]);

  const canUndoCanvas = !editorReadOnly && !activeSuperNodeId && canvasHistoryVersion >= 0 && undoStackRef.current.length > 0;
  const canRedoCanvas = !editorReadOnly && !activeSuperNodeId && canvasHistoryVersion >= 0 && redoStackRef.current.length > 0;

  const graphIssues = useMemo(
    () => validateFlowGraph({ workflowId: workflow.id, nodes: hydrateMissingEtlDatasetInputs(nodes, edges), edges }),
    [edges, nodes, workflow.id],
  );

  useEffect(() => {
    nodesRef.current = nodes;
  }, [nodes]);

  useEffect(() => {
    edgesRef.current = edges;
  }, [edges]);

  useEffect(() => {
    canvasNotesRef.current = canvasNotes;
  }, [canvasNotes]);

  useEffect(() => {
    superNodeNodesRef.current = superNodeNodes;
  }, [superNodeNodes]);

  useEffect(() => {
    superNodeEdgesRef.current = superNodeEdges;
  }, [superNodeEdges]);

  useEffect(() => {
    superNodeNotesRef.current = superNodeNotes;
  }, [superNodeNotes]);

  useEffect(() => {
    const nextPayload = flowToPayload(initial.nodes, initial.edges, initial.canvasNotes);
    const nextSignature = graphSignature(nextPayload);
    const workflowChanged = loadedWorkflowIdRef.current !== workflow.id;
    const remoteRevision = workflow.graph_revision ?? 0;
    if (!workflowChanged && (revisionGuardRef.current.conflicted || remoteRevision < revisionGuardRef.current.revision)) return;
    if (workflowChanged) {
      revisionGuardRef.current = new WorkflowRevisionGuard(remoteRevision);
      editConflictShownRef.current = false;
      setHasEditConflict(false);
      setEditConflictOpen(false);
    }
    const currentSignature = graphSignature(flowToPayload(nodesRef.current, edgesRef.current, canvasNotesRef.current));
    const hasPendingLocalSave =
      autoSaveInFlightRef.current ||
      noteSaveInFlightRef.current ||
      autoSaveQueuedRef.current ||
      noteSaveQueuedRef.current ||
      autoSaveTimeoutRef.current !== null ||
      noteAutoSaveTimeoutRef.current !== null;
    const hasLocalUnsavedGraph =
      !workflowChanged &&
      currentSignature !== nextSignature &&
      (currentSignature !== savedGraphSignatureRef.current ||
        structureTouchedRef.current ||
        editingNodeId !== null ||
        activeSuperNodeId !== null ||
        hasPendingLocalSave);
    if (hasLocalUnsavedGraph) {
      lastRemoteGraphSignatureRef.current = nextSignature;
      lastRemoteGraphRevisionRef.current = remoteRevision;
      return;
    }
    revisionGuardRef.current.adopt(remoteRevision);
    if (!workflowChanged && currentSignature === nextSignature) {
      savedGraphSignatureRef.current = nextSignature;
      savedGraphStructureSignatureRef.current = graphStructureSignature(nextPayload);
      savedCanvasNotesSignatureRef.current = canvasNotesSignature(nextPayload.canvas_notes);
      lastRemoteGraphSignatureRef.current = nextSignature;
      lastRemoteGraphRevisionRef.current = remoteRevision;
      setDirty(false);
      setStructureDirty(false);
      setNotesDirty(false);
      structureTouchedRef.current = false;
      setAutoSaveStatus((status) => (status === "saving" ? status : "saved"));
      setAutoSaveError(null);
      return;
    }
    loadedWorkflowIdRef.current = workflow.id;
    savedGraphSignatureRef.current = nextSignature;
    savedGraphStructureSignatureRef.current = graphStructureSignature(nextPayload);
    savedCanvasNotesSignatureRef.current = canvasNotesSignature(nextPayload.canvas_notes);
    lastRemoteGraphSignatureRef.current = null;
    lastBroadcastGraphSignatureRef.current = null;
    graphBroadcastReadyRef.current = false;
    nodesRef.current = initial.nodes;
    edgesRef.current = initial.edges;
    canvasNotesRef.current = initial.canvasNotes;
    superNodeNodesRef.current = [];
    superNodeEdgesRef.current = [];
    superNodeNotesRef.current = [];
    setNodes(initial.nodes);
    setEdges(initial.edges);
    setCanvasNotes(initial.canvasNotes);
    setActiveSuperNodeId(null);
    setSuperNodeNodes([]);
    setSuperNodeEdges([]);
    setSuperNodeNotes([]);
    setSuperNodeNameDraft("");
    setSuperNodeCreateSelectionIds([]);
    setPaneMenu(null);
    setDirty(false);
    setStructureDirty(false);
    setNotesDirty(false);
    structureTouchedRef.current = false;
    setAutoSaveStatus("idle");
    setAutoSaveError(null);
    setPaletteCollapsed(false);
    clearCanvasHistory();
  }, [activeSuperNodeId, clearCanvasHistory, editingNodeId, initial, workflow.id, workflow.graph_revision]);

  useSuperNodeNameAutofocus(superNodeCreateSelectionIds.length, superNodeNameInputRef);

  useEffect(() => {
    if (editorReadOnly) {
      setDirty(false);
      setStructureDirty(false);
      setNotesDirty(false);
      structureTouchedRef.current = false;
      return;
    }
    const payload = flowToPayload(nodes, edges, canvasNotes);
    const nextStructureDirty = structureDirtyFromPayload(payload);
    const nextNotesDirty = canvasNotesSignature(payload.canvas_notes) !== savedCanvasNotesSignatureRef.current;
    setStructureDirty(nextStructureDirty);
    setNotesDirty(nextNotesDirty);
    setDirty(nextStructureDirty || nextNotesDirty);
  }, [canvasNotes, edges, editorReadOnly, nodes, structureDirtyFromPayload]);

  const autoSaveCurrentGraph = useCallback(async () => {
    if (editorReadOnly || draftDiscardedRef.current || revisionGuardRef.current.conflicted) return;

    const payload = flowToPayload(nodesRef.current, edgesRef.current, canvasNotesRef.current);
    if (isDraft && !savedDraftRef.current && payload.nodes.length === 0) return;
    const signature = graphSignature(payload);
    if (signature === savedGraphSignatureRef.current) {
      setAutoSaveStatus("saved");
      setAutoSaveError(null);
      setDirty(false);
      setStructureDirty(false);
      setNotesDirty(false);
      structureTouchedRef.current = false;
      return;
    }
    if (signature === lastRemoteGraphSignatureRef.current) {
      revisionGuardRef.current.adopt(lastRemoteGraphRevisionRef.current);
      savedGraphSignatureRef.current = signature;
      savedGraphStructureSignatureRef.current = graphStructureSignature(payload);
      savedCanvasNotesSignatureRef.current = canvasNotesSignature(payload.canvas_notes);
      setAutoSaveStatus("saved");
      setAutoSaveError(null);
      setDirty(false);
      setStructureDirty(false);
      setNotesDirty(false);
      structureTouchedRef.current = false;
      return;
    }
    if (noteSaveInFlightRef.current) {
      autoSaveQueuedRef.current = true;
      return;
    }
    if (autoSaveInFlightRef.current) {
      autoSaveQueuedRef.current = true;
      return;
    }

    autoSaveInFlightRef.current = true;
    setAutoSaveStatus("saving");
    setAutoSaveError(null);
    try {
      const savedWorkflow = await saveEditorGraph(payload);
      syncPersistedNodeIdsFromWorkflow(savedWorkflow);
      const latestPayload = flowToPayload(nodesRef.current, edgesRef.current, canvasNotesRef.current);
      const latestSignature = graphSignature(latestPayload);
      const latestStructureSignature = graphStructureSignature(latestPayload);
      const latestNotesSignature = canvasNotesSignature(latestPayload.canvas_notes);
      // Only the payload sent by this request was persisted. A newer edit may
      // not have reached the debounce queue yet when the response arrives.
      if (latestSignature !== signature) {
        savedGraphSignatureRef.current = signature;
        savedGraphStructureSignatureRef.current = graphStructureSignature(payload);
        savedCanvasNotesSignatureRef.current = canvasNotesSignature(payload.canvas_notes);
        autoSaveQueuedRef.current = true;
        const currentStructureDirty = latestStructureSignature !== savedGraphStructureSignatureRef.current;
        const currentNotesDirty = latestNotesSignature !== savedCanvasNotesSignatureRef.current;
        structureTouchedRef.current = currentStructureDirty;
        setDirty(true);
        setStructureDirty(currentStructureDirty);
        setNotesDirty(currentNotesDirty);
      } else {
        savedGraphSignatureRef.current = latestSignature;
        savedGraphStructureSignatureRef.current = latestStructureSignature;
        savedCanvasNotesSignatureRef.current = latestNotesSignature;
        autoSaveQueuedRef.current = false;
        noteSaveQueuedRef.current = false;
        structureTouchedRef.current = false;
        setDirty(false);
        setStructureDirty(false);
        setNotesDirty(false);
      }
      setAutoSaveStatus("saved");
    } catch (error: any) {
      setAutoSaveStatus("error");
      setAutoSaveError(friendlyErrorMessage(error, "No se pudo guardar automaticamente."));
      setDirty(true);
      setStructureDirty(true);
      structureTouchedRef.current = true;
    } finally {
      autoSaveInFlightRef.current = false;
      if (autoSaveQueuedRef.current) {
        autoSaveQueuedRef.current = false;
        window.setTimeout(() => {
          void autoSaveCurrentGraph();
        }, 150);
      } else if (noteSaveQueuedRef.current) {
        noteSaveQueuedRef.current = false;
        window.setTimeout(() => {
          void autoSaveCanvasNotes();
        }, 150);
      }
    }
  }, [editorReadOnly, isDraft, qc, saveEditorGraph, syncPersistedNodeIdsFromWorkflow, workflow.id]);

  useEffect(() => {
    if (onDraftSaved && savedDraftRef.current && !dirty && !editingNodeId && !activeSuperNodeId && autoSaveStatus === "saved") {
      onDraftSaved(savedDraftRef.current);
    }
  }, [activeSuperNodeId, autoSaveStatus, dirty, editingNodeId, onDraftSaved]);

  const autoSaveCanvasNotes = useCallback(async () => {
    if (editorReadOnly || revisionGuardRef.current.conflicted) return;
    if (isDraft) return autoSaveCurrentGraph();

    const payload = flowToPayload(nodesRef.current, edgesRef.current, canvasNotesRef.current);
    const signature = graphSignature(payload);
    if (signature === savedGraphSignatureRef.current) {
      setAutoSaveStatus("saved");
      setAutoSaveError(null);
      setDirty(false);
      setStructureDirty(false);
      setNotesDirty(false);
      structureTouchedRef.current = false;
      return;
    }
    const notesSignature = canvasNotesSignature(payload.canvas_notes);
    if (notesSignature === savedCanvasNotesSignatureRef.current) {
      const currentStructureDirty = structureDirtyFromPayload(payload);
      setAutoSaveStatus("saved");
      setAutoSaveError(null);
      setNotesDirty(false);
      setStructureDirty(currentStructureDirty);
      setDirty(currentStructureDirty);
      return;
    }
    if (autoSaveInFlightRef.current) {
      noteSaveQueuedRef.current = true;
      return;
    }
    if (noteSaveInFlightRef.current) {
      noteSaveQueuedRef.current = true;
      return;
    }

    noteSaveInFlightRef.current = true;
    setAutoSaveStatus("saving");
    setAutoSaveError(null);
    try {
      await WorkflowsApi.saveCanvasNotes(workflow.id, { canvas_notes: payload.canvas_notes }, revisionGuardRef.current);
      const latestPayload = flowToPayload(nodesRef.current, edgesRef.current, canvasNotesRef.current);
      const latestSignature = graphSignature(latestPayload);
      const latestNotesSignature = canvasNotesSignature(latestPayload.canvas_notes);
      const currentNotesDirty = latestNotesSignature !== notesSignature;
      savedCanvasNotesSignatureRef.current = notesSignature;
      const currentStructureDirty = structureDirtyFromPayload(latestPayload);
      if (!currentStructureDirty && !currentNotesDirty) {
        savedGraphSignatureRef.current = latestSignature;
      } else if (!currentStructureDirty) {
        savedGraphSignatureRef.current = signature;
      }
      if (currentStructureDirty) {
        autoSaveQueuedRef.current = true;
      }
      if (currentNotesDirty) {
        noteSaveQueuedRef.current = true;
      }
      structureTouchedRef.current = currentStructureDirty;
      setNotesDirty(currentNotesDirty);
      setStructureDirty(currentStructureDirty);
      setDirty(currentStructureDirty || currentNotesDirty);
      setAutoSaveStatus("saved");
    } catch (error: any) {
      handleEditConflict(error, workflow.id);
      setAutoSaveStatus("error");
      setAutoSaveError(friendlyErrorMessage(error, "No se pudieron guardar los comentarios."));
      setDirty(true);
      setNotesDirty(true);
    } finally {
      noteSaveInFlightRef.current = false;
      if (autoSaveQueuedRef.current) {
        autoSaveQueuedRef.current = false;
        window.setTimeout(() => {
          void autoSaveCurrentGraph();
        }, 150);
      } else if (noteSaveQueuedRef.current) {
        noteSaveQueuedRef.current = false;
        window.setTimeout(() => {
          void autoSaveCanvasNotes();
        }, 150);
      }
    }
  }, [autoSaveCurrentGraph, editorReadOnly, handleEditConflict, isDraft, qc, structureDirtyFromPayload, workflow.id]);

  const scheduleAutoSave = useCallback(
    (delay = 900) => {
      if (editorReadOnly || revisionGuardRef.current.conflicted) return;
      if (autoSaveTimeoutRef.current) window.clearTimeout(autoSaveTimeoutRef.current);
      autoSaveTimeoutRef.current = window.setTimeout(() => {
        autoSaveTimeoutRef.current = null;
        void autoSaveCurrentGraph();
      }, delay);
    },
    [autoSaveCurrentGraph, editorReadOnly],
  );

  const scheduleCanvasNoteAutoSave = useCallback(
    (delay = 500) => {
      if (editorReadOnly || revisionGuardRef.current.conflicted) return;
      if (noteAutoSaveTimeoutRef.current) window.clearTimeout(noteAutoSaveTimeoutRef.current);
      noteAutoSaveTimeoutRef.current = window.setTimeout(() => {
        noteAutoSaveTimeoutRef.current = null;
        void autoSaveCanvasNotes();
      }, delay);
    },
    [autoSaveCanvasNotes, editorReadOnly],
  );

  const persistGraphSnapshotImmediately = useCallback(
    async (
      snapshot: FlowSnapshot,
      errorFallback = "No se pudo guardar la configuracion antes de reiniciar.",
    ) => {
      if (autoSaveTimeoutRef.current) {
        window.clearTimeout(autoSaveTimeoutRef.current);
        autoSaveTimeoutRef.current = null;
      }
      if (noteAutoSaveTimeoutRef.current) {
        window.clearTimeout(noteAutoSaveTimeoutRef.current);
        noteAutoSaveTimeoutRef.current = null;
      }
      for (
        let attempt = 0;
        attempt < 120 && (autoSaveInFlightRef.current || noteSaveInFlightRef.current);
        attempt += 1
      ) {
        await new Promise<void>((resolve) => window.setTimeout(resolve, 50));
      }
      if (autoSaveInFlightRef.current || noteSaveInFlightRef.current) {
        throw new Error("Hay un guardado automatico en curso. Intenta guardar de nuevo en unos segundos.");
      }
      const payload = flowToPayload(snapshot.nodes, snapshot.edges, snapshot.canvasNotes);
      const signature = graphSignature(payload);
      autoSaveInFlightRef.current = true;
      setAutoSaveStatus("saving");
      setAutoSaveError(null);
      try {
        const savedWorkflow = await saveEditorGraph(payload);
        syncPersistedNodeIdsFromWorkflow(savedWorkflow);
        const latestPayload = flowToPayload(nodesRef.current, edgesRef.current, canvasNotesRef.current);
        const latestSignature = graphSignature(latestPayload);
        const latestStructureSignature = graphStructureSignature(latestPayload);
        const latestNotesSignature = canvasNotesSignature(latestPayload.canvas_notes);
        if (latestSignature !== signature) {
          savedGraphSignatureRef.current = signature;
          savedGraphStructureSignatureRef.current = graphStructureSignature(payload);
          savedCanvasNotesSignatureRef.current = canvasNotesSignature(payload.canvas_notes);
          autoSaveQueuedRef.current = true;
          const currentStructureDirty =
            latestStructureSignature !== savedGraphStructureSignatureRef.current;
          const currentNotesDirty =
            latestNotesSignature !== savedCanvasNotesSignatureRef.current;
          structureTouchedRef.current = currentStructureDirty;
          setDirty(true);
          setStructureDirty(currentStructureDirty);
          setNotesDirty(currentNotesDirty);
        } else {
          savedGraphSignatureRef.current = latestSignature;
          savedGraphStructureSignatureRef.current = latestStructureSignature;
          savedCanvasNotesSignatureRef.current = latestNotesSignature;
          autoSaveQueuedRef.current = false;
          noteSaveQueuedRef.current = false;
          structureTouchedRef.current = false;
          setDirty(false);
          setStructureDirty(false);
          setNotesDirty(false);
        }
        setAutoSaveStatus("saved");
      } catch (error: any) {
        setAutoSaveStatus("error");
        setAutoSaveError(friendlyErrorMessage(error, errorFallback));
        setDirty(true);
        setStructureDirty(true);
        structureTouchedRef.current = true;
        throw error;
      } finally {
        autoSaveInFlightRef.current = false;
        if (autoSaveQueuedRef.current) {
          autoSaveQueuedRef.current = false;
          window.setTimeout(() => {
            void autoSaveCurrentGraph();
          }, 150);
        }
      }
    },
    [autoSaveCurrentGraph, qc, saveEditorGraph, syncPersistedNodeIdsFromWorkflow, workflow.id],
  );

  useEffect(() => {
    if (!notesDirty || editorReadOnly) return;
    scheduleCanvasNoteAutoSave();
  }, [editorReadOnly, notesDirty, scheduleCanvasNoteAutoSave]);

  useEffect(() => {
    return () => {
      if (autoSaveTimeoutRef.current) {
        window.clearTimeout(autoSaveTimeoutRef.current);
        autoSaveTimeoutRef.current = null;
      }
      if (noteAutoSaveTimeoutRef.current) {
        window.clearTimeout(noteAutoSaveTimeoutRef.current);
        noteAutoSaveTimeoutRef.current = null;
      }
      if (editorReadOnly || draftDiscardedRef.current || revisionGuardRef.current.conflicted) return;
      const payload = flowToPayload(nodesRef.current, edgesRef.current, canvasNotesRef.current);
      if (isDraft && !savedDraftRef.current && payload.nodes.length === 0) return;
      const signature = graphSignature(payload);
      if (!graphPayloadRequiresPersistence(payload, savedGraphSignatureRef.current)) return;
      if (autoSaveInFlightRef.current || noteSaveInFlightRef.current) {
        autoSaveQueuedRef.current = true;
        return;
      }
      void saveEditorGraph(payload)
        .then(() => {
          void qc.invalidateQueries({ queryKey: ["workflow-editor-bootstrap", workflow.id], refetchType: "none" });
          savedGraphSignatureRef.current = signature;
          savedGraphStructureSignatureRef.current = graphStructureSignature(payload);
          savedCanvasNotesSignatureRef.current = canvasNotesSignature(payload.canvas_notes);
          autoSaveQueuedRef.current = false;
          noteSaveQueuedRef.current = false;
        })
        .catch(() => undefined);
    };
  }, [editorReadOnly, isDraft, qc, saveEditorGraph, workflow.id]);

  useCanvasUnsavedExitGuard({
    dirty,
    readOnly: editorReadOnly,
    message: t("flow.unsavedExit"),
    onPendingNavigation: setPendingNavigationPath,
  });

  const graphErrors = graphIssues.filter((issue) => issue.severity === "error");
  const blockingGraphErrors = graphErrors.filter(
    (issue) => !CONFIGURATION_ISSUE_CODES.has(issue.code),
  );
  const configurationIssues = graphIssues.filter((issue) =>
    CONFIGURATION_ISSUE_CODES.has(issue.code),
  );

  useEffect(() => {
    if (!structureDirty || editorReadOnly) return;
    scheduleAutoSave();
  }, [editorReadOnly, scheduleAutoSave, structureDirty]);
  const etlSourceNodes = useMemo(
    () => etlSourcesForSelection(canvasNodesRaw, canvasEdgesRaw, editingNodeId),
    [canvasNodesRaw, canvasEdgesRaw, editingNodeId],
  );
  const etlSourceSignature = useMemo(
    () =>
      etlSourceNodes
        .map((item) => `${item.nodeId}:${item.type}:${JSON.stringify(item.config)}`)
        .join("|"),
    [etlSourceNodes],
  );
  const [automaticSchemaInferenceEnabled, setAutomaticSchemaInferenceEnabled] = useState(false);
  useEffect(() => {
    setAutomaticSchemaInferenceEnabled(false);
    if (!active || etlSourceNodes.length === 0) return;

    let idleId: number | null = null;
    const delayId = window.setTimeout(() => {
      const enable = () => setAutomaticSchemaInferenceEnabled(true);
      if ("requestIdleCallback" in window) {
        idleId = window.requestIdleCallback(enable, { timeout: 4_000 });
      } else {
        enable();
      }
    }, 250);

    return () => {
      window.clearTimeout(delayId);
      if (idleId !== null && "cancelIdleCallback" in window) {
        window.cancelIdleCallback(idleId);
      }
    };
  }, [active, etlSourceNodes.length, etlSourceSignature]);
  const etlSourceSchemas = useQuery({
    queryKey: ["etl-source-schemas", workflow.id, etlSourceSignature],
    queryFn: async () => {
      const entries: Array<readonly [string, EtlSchema | undefined]> = [];
      // Schema discovery is a convenience for the editor. Run it after the
      // authoritative runtime state has painted and one source at a time so
      // several large/network files cannot saturate the API together.
      for (const item of etlSourceNodes) {
        try {
          const schema = await EtlApi.schema({
            workflow_id: workflow.id,
            node_key: item.nodeId,
            node_type: item.type,
            config: item.config,
            prefer_config: true,
            max_file_bytes: 16 * 1024 * 1024,
          });
          entries.push([item.nodeId, schema] as const);
        } catch {
          entries.push([item.nodeId, undefined] as const);
        }
      }
      return Object.fromEntries(entries) as Record<string, EtlSchema | undefined>;
    },
    enabled: active && automaticSchemaInferenceEnabled && etlSourceNodes.length > 0,
    staleTime: 5 * 60_000,
    gcTime: 15 * 60_000,
    refetchOnWindowFocus: false,
    retry: 0,
  });
  const etlRuntimeStates = useQuery({
    queryKey: ["etl-runtime-states", workflow.id],
    queryFn: () => EtlApi.state(workflow.id),
    enabled: active && (nodes.some((node) => isDatasetProducerNodeType((node.data as SfNodeData).type)) ||
      superNodeNodes.some((node) => isDatasetProducerNodeType((node.data as SfNodeData).type))),
    staleTime: 120_000,
    refetchInterval: !active || tunneledAccess ? false : pollInterval(120_000, 300_000),
    refetchIntervalInBackground: false,
    retry: 1,
  });
  const {
    ResourceTopIcon,
    activeCacheInventoryData,
    cacheInventory,
    canvasResourceSummary,
    compactLegacyCache,
    deleteCacheFiles,
    deleteNodeCache,
    legacyCacheFiles,
    legacyCacheLabel,
    nodeCachePathsByKey,
    resourceActiveNodeCount,
    resourceHasCache,
    resourceLargestFile,
    resourceMeasuredNodeCount,
    resourceNodesByConsumption,
    resourcePeakRssLabel,
    resourcePeakRssNode,
    resourceTopAccent,
    resourceTopCpuLabel,
    resourceTopCpuNode,
    resourceTopNode,
    resourceTopShare,
    resourceTopTypeLabel,
    resourceTotalBytes,
    selectedCacheBytes,
    selectedCachePaths,
    setSelectedCachePaths,
  } = useCanvasResourceController({
    workflowId: workflow.id,
    nodes,
    resourceManagerOpen,
    theme,
    t,
    toast,
    onCanvasResourceSummaryChange,
  });
  const etlRuntimeSchemas = useMemo<Record<string, EtlSchema | undefined>>(() => {
    const entries = (etlRuntimeStates.data?.nodes ?? [])
      .map((runtime): [string, EtlSchema] | null => {
        if (!runtime.schema || Object.keys(runtime.schema).length === 0) return null;
        if (runtime.runtime_state === "stale_config") return null;
        if (!etlRuntimeHasReadyOutput(runtime)) return null;
        const path = runtime.output_path ?? runtime.report_path ?? "";
        return [
          runtime.node_key,
          {
            node_key: runtime.node_key,
            source: "runtime",
            execution_id: runtime.execution_id,
            path,
            format: path.split(".").pop() || "dataset",
            columns: Object.keys(runtime.schema),
            schema: runtime.schema,
            total_rows: runtime.row_count,
          },
        ];
      })
      .filter((item): item is [string, EtlSchema] => Boolean(item));
    return Object.fromEntries(entries);
  }, [etlRuntimeStates.data?.nodes]);
  const etlSchemaSources = useMemo(
    () => ({
      ...(etlSourceSchemas.data ?? {}),
      ...etlRuntimeSchemas,
    }),
    [etlRuntimeSchemas, etlSourceSchemas.data],
  );
  const etlSchemaByNodeId = useMemo(
    () => inferEtlSchemas(canvasNodesRaw, canvasEdgesRaw, etlSchemaSources),
    [canvasNodesRaw, canvasEdgesRaw, etlSchemaSources],
  );
  const hasSensorNodes = useMemo(
    () => nodes.some((node) => (node.data as SfNodeData).type === "sensor"),
    [nodes],
  );
  const [flowStreamConnected, setFlowStreamConnected] = useState(false);
  const historicalNodeRuntime = useQuery({
    queryKey: ["workflow-node-runtime", workflow.id],
    queryFn: ({ signal }) => WorkflowsApi.nodeRuntime(workflow.id, signal),
    enabled: active,
    staleTime: 6_000,
    retry: 1,
  });
  const latestFlowExecutions = useQuery({
    queryKey: ["workflow-executions", workflow.id],
    queryFn: ({ signal }) => ExecutionsApi.list(workflow.id, 20, signal),
    enabled: active,
    staleTime: hasSensorNodes ? 1_000 : 6_000,
    refetchInterval: (query) => {
      if (!active || tunneledAccess) return false;
      const executions = query.state.data as Execution[] | undefined;
      const hasLiveExecution = executions?.some((execution) => LIVE_EXECUTION_STATUSES.has(execution.status));
      if (hasLiveExecution) {
        // The execution SSE is authoritative while connected. Keep a slower
        // reconciliation tick only to discover a second concurrent path or
        // recover from a stream that closed without an error event.
        return flowStreamConnected
          ? pollInterval(4_000, 8_000)
          : pollInterval(1_000, 3_000);
      }
      return pollInterval(hasSensorNodes ? 8_000 : 15_000, hasSensorNodes ? 20_000 : 45_000);
    },
    refetchIntervalInBackground: false,
    retry: 1,
  });
  const refreshLatestCanvasExecution = latestFlowExecutions.refetch;
  useEffect(() => {
    if (active && showExecutionCanvas) void refreshLatestCanvasExecution();
  }, [active, refreshLatestCanvasExecution, showExecutionCanvas]);
  const workflowSchedules = useQuery({
    queryKey: ["workflow-schedules", workflow.id],
    queryFn: ({ signal }) => SchedulesApi.list(workflow.id, signal),
    enabled: active,
    staleTime: 120_000,
    refetchInterval: !active || tunneledAccess ? false : pollInterval(120_000, 300_000),
    refetchIntervalInBackground: false,
    retry: 1,
  });
  const workflowSensorSummary = useQuery({
    queryKey: ["workflow-sensors", workflow.id],
    queryFn: ({ signal }) => WorkflowsApi.sensorSummary(workflow.id, signal),
    enabled: active && !isEditingSuperNode && nodes.some((node) => (node.data as SfNodeData).type === "sensor"),
    staleTime: 15_000,
    refetchInterval: !active || tunneledAccess ? false : pollInterval(15_000, 45_000),
    refetchIntervalInBackground: false,
    retry: 1,
  });
  const workflowSensorOutputs = useQuery({
    queryKey: ["workflow-sensor-outputs", workflow.id],
    queryFn: ({ signal }) => WorkflowsApi.sensorOutputs(workflow.id, signal),
    enabled: active && canvasNodesRaw.some((node) => (node.data as SfNodeData).type === "sensor"),
    staleTime: 1_000,
    refetchInterval: !active || tunneledAccess
      ? false
      : latestFlowExecutions.data?.some((execution) => LIVE_EXECUTION_STATUSES.has(execution.status))
        ? flowStreamConnected
          ? pollInterval(4_000, 8_000)
          : pollInterval(1_000, 3_000)
        : pollInterval(8_000, 20_000),
    refetchIntervalInBackground: false,
    retry: 1,
  });
  const latestActiveFlowExecution = latestFlowExecutions.data?.find((execution) =>
    LIVE_EXECUTION_STATUSES.has(execution.status),
  );
  const latestRecentSensorExecution = latestFlowExecutions.data?.find((execution) =>
    isSensorTriggeredExecution(execution) &&
    execution.status !== "failed" &&
    execution.status !== "cancelled" &&
    isRecentExecutionActivity(execution, Date.now(), SENSOR_EXECUTION_NOTICE_MS),
  );
  const latestReplayableFlowExecution = latestFlowExecutions.data?.find((execution) =>
    executionMatchesCurrentWorkflowGraph(workflow, execution),
  );
  const concurrentFlowExecutionIds = useMemo(
    () =>
      collectConcurrentFlowExecutionIds({
        activeExecutionId,
        executions: latestFlowExecutions.data,
        localFlowExecutionId,
        localFlowExecutionIds,
      }),
    [activeExecutionId, latestFlowExecutions.data, localFlowExecutionId, localFlowExecutionIds],
  );
  const trackedExecutionId = newestExecutionId(
    ...localFlowExecutionIds,
    localFlowExecutionId,
    activeExecutionId,
    latestActiveFlowExecution?.id,
    latestRecentSensorExecution?.id,
    latestReplayableFlowExecution?.id,
  );
  // The review follows the latest run even if it belongs to an older graph
  // revision. Live editor tracking deliberately prefers the current graph.
  const latestCanvasExecutionId = newestExecutionId(latestFlowExecutions.data?.[0]?.id, trackedExecutionId);
  const concurrentlyPolledExecutionIds = useMemo(
    () => concurrentFlowExecutionIds.filter((executionId) => executionId !== trackedExecutionId),
    [concurrentFlowExecutionIds, trackedExecutionId],
  );
  const concurrentFlowExecutionDetails = useQuery({
    queryKey: ["flow-execution-details-concurrent", workflow.id, concurrentlyPolledExecutionIds.join(",")],
    queryFn: async ({ signal }) => {
      const details = await Promise.all(
        concurrentlyPolledExecutionIds.map((executionId) =>
          ExecutionsApi.get(executionId, signal).catch(() => null),
        ),
      );
      return details.filter((detail): detail is ExecutionDetail => Boolean(detail));
    },
    enabled: active && concurrentlyPolledExecutionIds.length > 0,
    staleTime: 0,
    refetchInterval: !active || tunneledAccess ? false : pollInterval(500, 2_000),
    refetchIntervalInBackground: false,
    retry: 1,
  });
  useEffect(() => {
    const authoritativeDetails = concurrentFlowExecutionDetails.data ?? [];
    if (authoritativeDetails.length === 0) return;
    const authoritativeIds = new Set(authoritativeDetails.map((detail) => detail.id));
    const terminalIds = new Set(
      authoritativeDetails
        .filter((detail) => isTerminalExecutionStatus(detail.status))
        .map((detail) => detail.id),
    );
    setHandoffFlowExecutionDetails((current) => {
      if (!Object.keys(current).some((executionId) => authoritativeIds.has(Number(executionId)))) {
        return current;
      }
      return Object.fromEntries(
        Object.entries(current).filter(([executionId]) => !authoritativeIds.has(Number(executionId))),
      );
    });
    if (terminalIds.size > 0) {
      setLocalFlowExecutionIds((current) => {
        if (![...current].some((executionId) => terminalIds.has(executionId))) return current;
        return new Set([...current].filter((executionId) => !terminalIds.has(executionId)));
      });
    }
  }, [concurrentFlowExecutionDetails.data]);
  const flowExecutionDetail = useQuery({
    queryKey: ["flow-execution-detail", trackedExecutionId],
    queryFn: ({ signal }) => ExecutionsApi.get(Number(trackedExecutionId), signal),
    enabled: active && Boolean(trackedExecutionId),
    staleTime: 0,
    refetchInterval: (query) => {
      if (!active) return false;
      const status = (query.state.data as ExecutionDetail | undefined)?.status;
      if (!status || isTerminalExecutionStatus(status)) return false;
      // SSE carries node/status events, but approval requests are part of the
      // execution snapshot. Keep a light poll while paused so decision actions
      // appear immediately on the canvas inspector.
      if (status === "paused") return pollInterval(500, 2_000);
      // Reconcile a missed terminal SSE (notably after an approval decision).
      return flowStreamConnected ? pollInterval(4_000, 8_000) : pollInterval(500, 2_000);
    },
    refetchIntervalInBackground: false,
    retry: 1,
  });
  const [streamedFlowExecutionDetail, setStreamedFlowExecutionDetail] = useState<ExecutionDetail | null>(null);
  const visibleFlowExecutionDetail =
    flowExecutionDetail.data && isTerminalExecutionStatus(flowExecutionDetail.data.status)
      ? flowExecutionDetail.data
      : streamedFlowExecutionDetail?.id === Number(trackedExecutionId)
      ? streamedFlowExecutionDetail
      : flowExecutionDetail.data;
  const activeFlowExecutionDetail = visibleFlowExecutionDetail ?? undefined;
  const activeFlowExecutionDetailRef = useRef<ExecutionDetail | undefined>(undefined);
  const lastRuntimeRefreshExecutionIdRef = useRef<number | null>(null);
  useEffect(() => {
    activeFlowExecutionDetailRef.current = activeFlowExecutionDetail;
  }, [activeFlowExecutionDetail]);
  const forgetTerminalNodeExecutions = useCallback((nodeKeys: Iterable<string>) => {
    const keys = new Set(
      Array.from(nodeKeys).map((nodeKey) => String(nodeKey).trim()).filter(Boolean),
    );
    if (keys.size === 0) return;
    setTerminalNodeExecutionsByKey((current) => {
      if (![...keys].some((nodeKey) => Object.prototype.hasOwnProperty.call(current, nodeKey))) return current;
      const next = { ...current };
      keys.forEach((nodeKey) => {
        delete next[nodeKey];
      });
      return next;
    });
  }, []);
  const rememberTerminalNodeExecutions = useCallback(
    (executions?: NodeExecution[] | null) => {
      const terminalExecutions = (executions ?? []).filter((nodeExecution) =>
        isTerminalExecutionStatus(nodeExecution.status),
      );
      if (terminalExecutions.length === 0) return;
      setTerminalNodeExecutionsByKey((current) => {
        let next = current;
        for (const nodeExecution of terminalExecutions) {
          const nodeKey = String(nodeExecution.node_key || "").trim();
          if (!nodeKey) continue;
          const resetFloor = runtimeResetFloorByNodeKeyRef.current[nodeKey];
          if (resetFloor !== undefined && Number(nodeExecution.execution_id ?? 0) <= resetFloor) {
            continue;
          }
          const normalized: NodeExecution = {
            ...nodeExecution,
            progress_percent: normalizedNodeProgress(nodeExecution.status, nodeExecution.progress_percent),
          };
          const previous = next[nodeKey];
          const preferred = preferNewestTerminalNodeExecution(previous, normalized);
          if (previous !== preferred) {
            if (next === current) next = { ...current };
            next[nodeKey] = preferred;
          }
        }
        return next;
      });
    },
    [],
  );
  useEffect(() => {
    rememberTerminalNodeExecutions(activeFlowExecutionDetail?.node_executions);
  }, [activeFlowExecutionDetail?.node_executions, rememberTerminalNodeExecutions]);
  useEffect(() => {
    (concurrentFlowExecutionDetails.data ?? []).forEach((detail) => {
      if (isTerminalExecutionStatus(detail.status)) {
        rememberTerminalNodeExecutions(detail.node_executions);
      }
    });
  }, [concurrentFlowExecutionDetails.data, rememberTerminalNodeExecutions]);
  const {
    isOpen: nodeConsoleOpen,
    loadingLogs: nodeConsoleLoadingLogs,
    hasOlderLogs: nodeConsoleHasOlderLogs,
    loadingOlderLogs: nodeConsoleLoadingOlderLogs,
    loadOlderLogs: loadOlderNodeConsoleLogs,
    recentExecutionFetching: sparkyConsoleRecentExecutionFetching,
    nodeLabel: sparkyConsoleNodeLabel,
    sourceLabel: sparkyConsoleSourceLabel,
    snapshot: sparkyConsoleSnapshot,
    open: openManagedNodeConsolePreview,
    close: closeSparkyConsolePreview,
    refresh: refreshSparkyConsolePreview,
  } = useNodeConsolePreviewController({
    workflowId: workflow.id,
    nodes: activeSuperNodeId ? superNodeNodes : nodes,
    activeFlowExecutionDetail,
  });
  const normalizeResetExecutionFloor = useCallback(
    (candidate?: number | null) => {
      const numericCandidate = Number(candidate);
      return Number.isFinite(numericCandidate) && numericCandidate > 0 ? numericCandidate : 0;
    },
    [],
  );
  useEffect(() => {
    if (!activeFlowExecutionDetail?.id) return;
    if (!isTerminalExecutionStatus(activeFlowExecutionDetail.status)) return;
    if (lastRuntimeRefreshExecutionIdRef.current === activeFlowExecutionDetail.id) return;
    lastRuntimeRefreshExecutionIdRef.current = activeFlowExecutionDetail.id;
    qc.invalidateQueries({ queryKey: ["workflow-node-runtime", workflow.id] });
    qc.invalidateQueries({ queryKey: ["etl-runtime-states", workflow.id] });
    qc.invalidateQueries({ queryKey: ["workflow-executions", workflow.id] });
  }, [activeFlowExecutionDetail?.id, activeFlowExecutionDetail?.status, qc, workflow.id]);
  useEffect(() => {
    if (localRunLaunchNodeKeys.size === 0) return;
    if (!localFlowExecutionId && localFlowExecutionIds.size === 0) {
      if (localRunLaunchPending) return;
      setLocalRunLaunchNodeKeys(new Set());
      return;
    }
    const locallyTrackedIds = new Set(localFlowExecutionIds);
    if (localFlowExecutionId) locallyTrackedIds.add(localFlowExecutionId);
    const localDetails = [
      ...Object.values(handoffFlowExecutionDetails),
      ...(concurrentFlowExecutionDetails.data ?? []),
      activeFlowExecutionDetail,
    ].filter(
      (detail): detail is ExecutionDetail =>
        Boolean(detail && locallyTrackedIds.has(detail.id)),
    );
    const executionNodes = localDetails.flatMap((detail) => detail.node_executions ?? []);
    const everyLocalExecutionTerminal =
      locallyTrackedIds.size > 0 &&
      [...locallyTrackedIds].every((executionId) =>
        localDetails.some(
          (detail) => detail.id === executionId && isTerminalExecutionStatus(detail.status),
        ),
      );
    const backendHasAuthoritativeNodeState =
      everyLocalExecutionTerminal ||
      [...localRunLaunchNodeKeys].every((nodeKey) =>
        executionNodes.some((nodeExecution) => nodeExecution.node_key === nodeKey),
      );
    if (backendHasAuthoritativeNodeState) {
      setLocalRunLaunchNodeKeys(new Set());
    }
  }, [
    activeFlowExecutionDetail?.id,
    activeFlowExecutionDetail?.node_executions,
    activeFlowExecutionDetail?.status,
    concurrentFlowExecutionDetails.data,
    handoffFlowExecutionDetails,
    localFlowExecutionId,
    localFlowExecutionIds,
    localRunLaunchPending,
    localRunLaunchNodeKeys.size,
  ]);
  useEffect(() => {
    if (!trackedExecutionId) {
      setStreamedFlowExecutionDetail(null);
      setFlowStreamConnected(false);
      return;
    }
    setStreamedFlowExecutionDetail((current) =>
      current?.id === Number(trackedExecutionId) ? current : null,
    );
  }, [trackedExecutionId]);
  useEffect(() => {
    const detail = flowExecutionDetail.data;
    if (!detail) return;
    detail.node_executions?.forEach((node) => debugLiveNodeEvent("poll", node));
    setStreamedFlowExecutionDetail((current) => {
      if (!current || current.id !== detail.id) return detail;
      if (isTerminalExecutionStatus(current.status) && !isTerminalExecutionStatus(detail.status)) return current;
      const detailIsOlder =
        typeof current.state_version === "number" &&
        typeof detail.state_version === "number" &&
        detail.state_version < current.state_version;
      return {
        ...current,
        ...(detailIsOlder ? {} : detail),
        node_executions: mergeNodeExecutions(
          current.node_executions ?? [],
          detail.node_executions ?? [],
        ),
      };
    });
  }, [flowExecutionDetail.data]);
  useEffect(() => {
    if (!active || !trackedExecutionId) return undefined;
    const executionId = Number(trackedExecutionId);
    if (!Number.isFinite(executionId)) return undefined;
    let disposed = false;
    let terminalReconciliation: Promise<void> | null = null;
    const reconcileTerminalSnapshot = () => {
      if (terminalReconciliation) return terminalReconciliation;
      terminalReconciliation = ExecutionsApi.get(executionId)
        .then((detail) => {
          if (disposed || !isTerminalExecutionStatus(detail.status)) return;
          qc.setQueryData(["flow-execution-detail", executionId], detail);
          setStreamedFlowExecutionDetail((current) =>
            reconcileAuthoritativeTerminalExecution(current, detail),
          );
        })
        .catch(() => {
          if (!disposed) {
            qc.invalidateQueries({ queryKey: ["flow-execution-detail", executionId] });
          }
        });
      return terminalReconciliation;
    };
    setFlowStreamConnected(false);
    const stream = openExecutionStream(executionId, {
      onNode: (node) => {
        debugLiveNodeEvent("sse", node);
        const resetFloor = runtimeResetFloorByNodeKeyRef.current[node.node_key];
        if (resetFloor !== undefined && executionId <= resetFloor) return;
        setStreamedFlowExecutionDetail((current) => {
          const referenced = activeFlowExecutionDetailRef.current;
          const base =
            current?.id === executionId
              ? current
              : referenced?.id === executionId
                ? referenced
                : createStreamedExecutionDetail(executionId, workflow.id, {
                    status: "running",
                    started_at: node.started_at ?? undefined,
                  });
          return {
            ...base,
            node_executions: upsertNodeExecution(base.node_executions ?? [], node),
          };
        });
      },
      onStatus: (status) => {
        setStreamedFlowExecutionDetail((current) => {
          const referenced = activeFlowExecutionDetailRef.current;
          const base =
            current?.id === executionId
              ? current
              : referenced?.id === executionId
                ? referenced
                : createStreamedExecutionDetail(executionId, workflow.id, status);
          if (
            typeof base.state_version === "number" &&
            typeof status.state_version === "number" &&
            status.state_version < base.state_version
          ) {
            return base;
          }
          return { ...base, ...status };
        });
        if (isTerminalExecutionStatus(status.status)) {
          void reconcileTerminalSnapshot();
        } else if (status.status === "paused") {
          // Approval requests are committed with the pause, but are not carried
          // by SSE status events. Fetch that snapshot immediately.
          void qc.invalidateQueries({ queryKey: ["flow-execution-detail", executionId] });
        }
      },
      onEnd: () => {
        setFlowStreamConnected(false);
        void reconcileTerminalSnapshot();
        qc.invalidateQueries({ queryKey: ["flow-execution-detail", executionId] });
        qc.invalidateQueries({ queryKey: ["workflow-executions", workflow.id] });
        qc.invalidateQueries({ queryKey: ["etl-runtime-states", workflow.id] });
        qc.invalidateQueries({ queryKey: ["workflow-sensors", workflow.id] });
      },
      onError: () => {
        setFlowStreamConnected(false);
        qc.invalidateQueries({ queryKey: ["flow-execution-detail", executionId] });
      },
    }, undefined, { includeLogs: false });
    stream.onopen = () => setFlowStreamConnected(true);
    return () => {
      disposed = true;
      setFlowStreamConnected(false);
      stream.close();
    };
  }, [active, qc, trackedExecutionId, workflow.id]);
  const applyRuntimeResetToCanvas = useCallback(
    (nodeKeys: string[], resetExecutionFloor?: number | null) => {
      const resetKeys = new Set(
        nodeKeys.map((nodeKey) => String(nodeKey).trim()).filter(Boolean),
      );
      if (resetKeys.size === 0) return;

      forgetTerminalNodeExecutions(resetKeys);
      void qc.invalidateQueries({ queryKey: ["workflow-editor-bootstrap", workflow.id], refetchType: "none" });
      qc.setQueryData<NodeExecution[]>(["workflow-node-runtime", workflow.id], (current) =>
        current?.filter((node) => !resetKeys.has(node.node_key)),
      );
      qc.invalidateQueries({ queryKey: ["workflow-node-runtime", workflow.id] });
      const resetFloor = normalizeResetExecutionFloor(resetExecutionFloor);
      const currentResetFloors = runtimeResetFloorByNodeKeyRef.current;
      const nextResetFloors = { ...currentResetFloors };
      let resetFloorsChanged = false;
      resetKeys.forEach((nodeKey) => {
        const previous = nextResetFloors[nodeKey];
        const value = Math.max(previous ?? 0, resetFloor);
        if (previous !== value) resetFloorsChanged = true;
        nextResetFloors[nodeKey] = value;
      });
      if (resetFloorsChanged) {
        runtimeResetFloorByNodeKeyRef.current = nextResetFloors;
        setRuntimeResetFloorByNodeKey(nextResetFloors);
      }
      qc.setQueryData<EtlRuntimeState>(["etl-runtime-states", workflow.id], (current) => {
        if (!current) return current;
        let changed = false;
        const runtimeNodes = current.nodes.map((runtime) => {
          if (!resetKeys.has(runtime.node_key)) return runtime;
          changed = true;
          return resetEtlRuntimeNodeState(runtime);
        });
        return changed ? { ...current, nodes: runtimeNodes } : current;
      });
      qc.setQueriesData<ExecutionDetail | undefined>(
        { queryKey: ["flow-execution-detail"] },
        (current) => {
          if (!current || current.workflow_id !== workflow.id || current.id > resetFloor) return current;
          const previousNodeExecutions = current.node_executions ?? [];
          const nextNodeExecutions = previousNodeExecutions.filter(
            (nodeExecution) => !resetKeys.has(nodeExecution.node_key),
          );
          const approvalRequests = (current.approval_requests ?? []).filter(
            (request) => !resetKeys.has(request.node_key),
          );
          if (nextNodeExecutions.length === previousNodeExecutions.length && approvalRequests.length === (current.approval_requests ?? []).length) return current;
          return { ...current, node_executions: nextNodeExecutions, approval_requests: approvalRequests };
        },
      );
      setStreamedFlowExecutionDetail((current) => {
        if (!current) return current;
        const previousNodeExecutions = current.node_executions ?? [];
        const nextNodeExecutions = previousNodeExecutions.filter(
          (nodeExecution) => !resetKeys.has(nodeExecution.node_key),
        );
        return { ...current, node_executions: nextNodeExecutions,
          approval_requests: (current.approval_requests ?? []).filter((request) => !resetKeys.has(request.node_key)) };
      });
      setNodes((current) => {
        let changed = false;
        const next = current.map((node) => {
          if (!resetKeys.has(node.id)) return node;
          changed = true;
          return {
            ...node,
            data: clearCanvasNodeRuntimeData(node.data as SfNodeData),
          };
        });
        if (changed) nodesRef.current = next;
        return changed ? next : current;
      });
      setSuperNodeNodes((current) => {
        let changed = false;
        const next = current.map((node) => {
          if (!resetKeys.has(node.id)) return node;
          changed = true;
          return {
            ...node,
            data: clearCanvasNodeRuntimeData(node.data as SfNodeData),
          };
        });
        if (changed) superNodeNodesRef.current = next;
        return changed ? next : current;
      });
    },
    [forgetTerminalNodeExecutions, normalizeResetExecutionFloor, qc, workflow.id],
  );
  const concurrentRenderableFlowExecutionDetails = useMemo(
    () =>
      mergeRenderableFlowExecutionDetails({
        activeFlowExecutionDetail,
        concurrentFlowExecutionDetails: [
          ...Object.values(handoffFlowExecutionDetails),
          ...(concurrentFlowExecutionDetails.data ?? []),
        ],
        concurrentFlowExecutionIds,
        streamedFlowExecutionDetail,
        trackedExecutionId,
      }).filter(
        (detail) =>
          !executionInvalidatedByRuntimeReset(detail, runtimeResetFloorByNodeKey),
      ),
    [
      activeFlowExecutionDetail,
      concurrentFlowExecutionDetails.data,
      concurrentFlowExecutionIds,
      handoffFlowExecutionDetails,
      runtimeResetFloorByNodeKey,
      streamedFlowExecutionDetail,
      trackedExecutionId,
    ],
  );
  const activeReuseExecutionIds = useMemo(() => new Set(
    concurrentRenderableFlowExecutionDetails
      .filter((detail) => LIVE_EXECUTION_STATUSES.has(detail.status))
      .map((detail) => detail.id),
  ), [concurrentRenderableFlowExecutionDetails]);
  const runningRuntimeNodeActive = (etlRuntimeStates.data?.nodes ?? []).some(
    (node) => node.status === "running" || node.runtime_state === "running",
  );
  const runningFlowNodeActive = concurrentRenderableFlowExecutionDetails.some((detail) =>
    LIVE_EXECUTION_STATUSES.has(detail.status) &&
    (detail.node_executions ?? []).some(
      (node) => node.status === "queued" || node.status === "running" || node.status === "paused",
    ),
  );
  const trackedExecutionStillActive = Boolean(
    (localFlowExecutionId || activeExecutionId) &&
      (!activeFlowExecutionDetail?.status || !isTerminalExecutionStatus(activeFlowExecutionDetail.status)),
  );
  const recentSensorExecutionNoticeActive = Boolean(
    activeFlowExecutionDetail &&
      isSensorTriggeredExecution(activeFlowExecutionDetail) &&
      activeFlowExecutionDetail.status !== "failed" &&
      activeFlowExecutionDetail.status !== "cancelled" &&
      isRecentExecutionActivity(activeFlowExecutionDetail, Date.now(), SENSOR_EXECUTION_NOTICE_MS),
  );
  const suppressHistoricalRuntimeErrors = Boolean(
    runWorkflowPending ||
      runWorkflowPreparing ||
      localRunLaunchPending ||
      (trackedExecutionId &&
        (!activeFlowExecutionDetail?.status || !isTerminalExecutionStatus(activeFlowExecutionDetail.status))),
  );
  const executionClockActive = Boolean(
    trackedExecutionStillActive ||
      recentSensorExecutionNoticeActive ||
      (activeFlowExecutionDetail?.status && !isTerminalExecutionStatus(activeFlowExecutionDetail.status)) ||
      runningRuntimeNodeActive ||
      runningFlowNodeActive,
  );
  const flowNodeStopwatchesRef = useRef<Map<string, FlowNodeStopwatch>>(new Map());
  const executionClockTick = useExecutionClockTick(executionClockActive);
  const resolveFlowNodeTiming = useCallback(
    ({
      nodeId,
      nodeIsRunning,
      startedAt,
      finishedAt,
      elapsedMs,
      liveElapsedMs,
      runtimeDurationMs,
      executionId,
      nowMs,
    }: {
      nodeId: string;
      nodeIsRunning: boolean;
      startedAt?: string | null;
      finishedAt?: string | null;
      elapsedMs?: number | null;
      liveElapsedMs?: number | null;
      runtimeDurationMs?: number | null;
      executionId?: number | null;
      nowMs: number;
    }) => {
      const key = flowNodeStopwatchKey(executionId ?? trackedExecutionId, nodeId);
      const existing = flowNodeStopwatchesRef.current.get(key);
      const backendStartedAtMs = timestampMs(startedAt);
      const backendDuration = finiteDurationMs(elapsedMs) ?? durationMs(startedAt, finishedAt);
      const backendLiveDuration = finiteDurationMs(liveElapsedMs);
      const runtimeDuration = finiteDurationMs(runtimeDurationMs);

      if (nodeIsRunning) {
        const startedAtMs = backendStartedAtMs ?? existing?.startedAtMs ?? nowMs;
        const startedAtIso = startedAt ?? existing?.startedAtIso ?? new Date(startedAtMs).toISOString();
        const liveDuration = resolvedLiveNodeDurationMs({
          backendLiveDurationMs: backendLiveDuration,
          nowMs,
          previousDurationMs: existing?.lastDurationMs,
          runtimeDurationMs: runtimeDuration,
          startedAtMs,
        });
        flowNodeStopwatchesRef.current.set(key, {
          startedAtMs,
          startedAtIso,
          lastDurationMs: liveDuration,
        });
        return {
          durationMs: liveDuration,
          startedAt: startedAtIso,
          finishedAt: finishedAt ?? null,
        };
      }

      flowNodeStopwatchesRef.current.delete(key);
      const observedDuration = existing?.lastDurationMs ?? null;
      const measuredDuration = backendDuration ?? runtimeDuration ?? null;
      const finalDuration = measuredDuration ?? observedDuration;
      return {
        durationMs: finalDuration !== null && finalDuration > 0 ? finalDuration : null,
        startedAt: startedAt ?? existing?.startedAtIso ?? null,
        finishedAt: finishedAt ?? null,
      };
    },
    [trackedExecutionId],
  );
  const etlRuntimeStateByNode = useMemo(
    () =>
      new Map(
        (etlRuntimeStates.data?.nodes ?? []).map((item) => [item.node_key, item] as const),
      ),
    [etlRuntimeStates.data],
  );
  const activeFlowExecutionNodeByKey = useMemo(
    () =>
      mergeActiveFlowExecutionNodeByKey({
        details: concurrentRenderableFlowExecutionDetails,
        runtimeResetFloorByNodeKey,
      }),
    [concurrentRenderableFlowExecutionDetails, runtimeResetFloorByNodeKey],
  );
  const currentExecutionScopeNodeKeys = useMemo(
    () =>
      resolveCurrentExecutionScopeNodeKeys({
        activeFlowExecutionDetail,
        concurrentRenderableFlowExecutionDetails,
        edges,
        etlRuntimeStateByNode,
        localFlowExecutionId,
        localRunLaunchNodeKeys,
        nodes,
        runWorkflowPending,
        trackedExecutionId,
      }),
    [
      activeFlowExecutionDetail,
      concurrentRenderableFlowExecutionDetails,
      edges,
      etlRuntimeStateByNode,
      localFlowExecutionId,
      localRunLaunchNodeKeys,
      nodes,
      runWorkflowPending,
      trackedExecutionId,
    ],
  );
  const currentExecutionPendingNodeKeys = useMemo(
    () =>
      resolveCurrentExecutionPendingNodeKeys({
        activeFlowExecutionNodeByKey,
        currentExecutionScopeNodeKeys,
      }),
    [activeFlowExecutionNodeByKey, currentExecutionScopeNodeKeys],
  );
  const flowExecutionNodeByKey = useMemo(
    () => {
      const merged = mergeFlowExecutionNodeByKey({
        activeFlowExecutionNodeByKey,
        currentExecutionScopeNodeKeys,
        runtimeResetFloorByNodeKey,
        terminalNodeExecutionsByKey,
        historicalNodeExecutions: historicalNodeRuntime.data,
      });
      return reconcileCausalNodeExecutionStates(merged, edges, nodes);
    },
    [
      activeFlowExecutionNodeByKey,
      currentExecutionScopeNodeKeys,
      edges,
      historicalNodeRuntime.data,
      nodes,
      runtimeResetFloorByNodeKey,
      terminalNodeExecutionsByKey,
    ],
  );
  const pendingApprovalByNodeKey = useMemo(() => {
    const requests = new Map<string, ApprovalRequest>();
    concurrentRenderableFlowExecutionDetails
      .filter((detail) => detail.status === "paused" || detail.status === "running")
      .forEach((detail) => {
        (detail.approval_requests ?? [])
          .filter((request) => request.status === "pending")
          .forEach((request) => requests.set(request.node_key, request));
      });
    return requests;
  }, [concurrentRenderableFlowExecutionDetails]);
  const workflowSensorByNode = useMemo(
    () =>
      new Map(
        (workflowSensorSummary.data?.sensors ?? []).map((sensor) => [sensor.node_key, sensor] as const),
      ),
    [workflowSensorSummary.data?.sensors],
  );
  const runtimeStateHydrating =
    (historicalNodeRuntime.isLoading && !historicalNodeRuntime.data) ||
    (latestFlowExecutions.isLoading && !latestFlowExecutions.data) ||
    (Boolean(trackedExecutionId) &&
      flowExecutionDetail.isLoading &&
      !flowExecutionDetail.data &&
      !streamedFlowExecutionDetail) ||
    (etlRuntimeStates.isLoading && !etlRuntimeStates.data);
  const persistSuperNodeGraph = useCallback(
    (nextNodes: Node[], nextEdges: Edge[], nextNotes: CanvasNote[] = superNodeNotesRef.current) => {
      if (!activeSuperNodeId) return;
      const payload = flowToPayload(nextNodes, nextEdges, nextNotes);
      const patchRootNodes = (currentNodes: Node[]) =>
        currentNodes.map((node) => {
          if (node.id !== activeSuperNodeId) return node;
          const data = node.data as SfNodeData;
          return {
            ...node,
            data: {
              ...data,
              config: {
                ...(data.config ?? {}),
                internal_nodes: payload.nodes,
                internal_edges: payload.edges,
                internal_notes: payload.canvas_notes,
              },
            } as SfNodeData,
          };
        });
      nodesRef.current = patchRootNodes(nodesRef.current);
      setNodes((currentNodes) => {
        const updatedNodes = patchRootNodes(currentNodes);
        nodesRef.current = updatedNodes;
        return updatedNodes;
      });
      markStructureDirty();
      scheduleAutoSave(300);
    },
    [activeSuperNodeId, markStructureDirty, scheduleAutoSave],
  );

  const setSuperNodeGraph = useCallback(
    (nextNodes: Node[], nextEdges: Edge[], persist = true, nextNotes: CanvasNote[] = superNodeNotesRef.current) => {
      superNodeNodesRef.current = nextNodes;
      superNodeEdgesRef.current = nextEdges;
      superNodeNotesRef.current = nextNotes;
      setSuperNodeNodes(nextNodes);
      setSuperNodeEdges(nextEdges);
      setSuperNodeNotes(nextNotes);
      if (persist) persistSuperNodeGraph(nextNodes, nextEdges, nextNotes);
    },
    [persistSuperNodeGraph],
  );

  const patchSensorEnabled = useCallback((nodeKey: string, enabled: boolean) => {
    setNodes((current) => {
      let changed = false;
      const next = current.map((node) => {
        const data = node.data as SfNodeData;
        if (node.id !== nodeKey || data.type !== "sensor") return node;
        const config = { ...(data.config ?? {}) };
        if (config.enabled === enabled) return node;
        changed = true;
        return {
          ...node,
          data: {
            ...data,
            config: { ...config, enabled },
          } as SfNodeData,
        };
      });
      if (changed) nodesRef.current = next;
      return changed ? next : current;
    });
  }, []);
  const applySensorSummaryToNodes = useCallback((summary?: WorkflowSensorSummary | null) => {
    if (!summary?.sensors.length) return;
    const enabledByNode = new Map(summary.sensors.map((sensor) => [sensor.node_key, sensor.enabled] as const));
    setNodes((current) => {
      let changed = false;
      const next = current.map((node) => {
        const enabled = enabledByNode.get(node.id);
        const data = node.data as SfNodeData;
        if (enabled === undefined || data.type !== "sensor") return node;
        const config = { ...(data.config ?? {}) };
        if (config.enabled === enabled) return node;
        changed = true;
        return {
          ...node,
          data: {
            ...data,
            config: { ...config, enabled },
          } as SfNodeData,
        };
      });
      if (changed) nodesRef.current = next;
      return changed ? next : current;
    });
  }, []);
  useEffect(() => {
    applySensorSummaryToNodes(workflowSensorSummary.data);
  }, [applySensorSummaryToNodes, workflowSensorSummary.data]);
  const toggleSensorState = useMutation({
    mutationFn: ({ nodeKey, enabled }: { nodeKey: string; enabled: boolean }) =>
      WorkflowsApi.updateSensor(workflow.id, nodeKey, enabled, revisionGuardRef.current),
    onMutate: async ({ nodeKey, enabled }) => {
      await qc.cancelQueries({ queryKey: ["workflow-sensors", workflow.id] });
      const previousEnabled =
        ((nodesRef.current.find((node) => node.id === nodeKey)?.data as SfNodeData | undefined)?.config?.enabled) !== false;
      setSensorToggleErrors((current) => {
        const next = { ...current };
        delete next[nodeKey];
        return next;
      });
      setSensorToggleLoadingKeys((current) => new Set(current).add(nodeKey));
      patchSensorEnabled(nodeKey, enabled);
      return { previousEnabled };
    },
    onSuccess: (sensor) => {
      patchSensorEnabled(sensor.node_key, sensor.enabled);
      qc.invalidateQueries({ queryKey: ["workflow-sensors", workflow.id] });
      qc.invalidateQueries({ queryKey: ["workflow-sensors-summary"] });
      qc.invalidateQueries({ queryKey: ["workflow", workflow.id] });
      qc.invalidateQueries({ queryKey: ["workflows"] });
      toast.success(
        sensor.enabled ? "Sensor activado" : "Sensor pausado",
        sensor.enabled ? "La próxima verificación se programará desde ahora." : "No se crearán nuevas verificaciones.",
      );
    },
    onError: (error: any, { nodeKey }, context) => {
      handleEditConflict(error, workflow.id);
      patchSensorEnabled(nodeKey, context?.previousEnabled ?? true);
      const message = friendlyErrorMessage(error, "No se pudo cambiar el estado del sensor.");
      setSensorToggleErrors((current) => ({ ...current, [nodeKey]: message }));
      toast.error(tr("No se pudo actualizar el sensor", "Failed to update sensor"), message);
    },
    onSettled: (_data, _error, { nodeKey }) => {
      setSensorToggleLoadingKeys((current) => {
        const next = new Set(current);
        next.delete(nodeKey);
        return next;
      });
    },
  });
  const toggleAllSensorStates = useMutation({
    mutationFn: ({ enabled }: { enabled: boolean }) => WorkflowsApi.updateSensors(workflow.id, enabled, revisionGuardRef.current),
    onMutate: async ({ enabled }) => {
      await qc.cancelQueries({ queryKey: ["workflow-sensors", workflow.id] });
      const previousNodes = nodesRef.current;
      const sensorKeys = previousNodes
        .filter((node) => (node.data as SfNodeData).type === "sensor")
        .map((node) => node.id);
      setSensorMenuOpen(false);
      setSensorToggleErrors({});
      setSensorToggleLoadingKeys((current) => {
        const next = new Set(current);
        next.add("__all__");
        sensorKeys.forEach((nodeKey) => next.add(nodeKey));
        return next;
      });
      sensorKeys.forEach((nodeKey) => patchSensorEnabled(nodeKey, enabled));
      return { previousNodes, sensorKeys };
    },
    onSuccess: (summary, { enabled }) => {
      applySensorSummaryToNodes(summary);
      qc.setQueryData<WorkflowSensorSummary>(["workflow-sensors", workflow.id], summary);
      qc.invalidateQueries({ queryKey: ["workflow-sensors-summary"] });
      qc.invalidateQueries({ queryKey: ["workflow", workflow.id] });
      qc.invalidateQueries({ queryKey: ["workflows"] });
      toast.success(
        enabled ? "Sensores activados" : "Sensores pausados",
        enabled ? "Se reprograman desde este momento, sin backlog." : "Las verificaciones futuras quedan detenidas.",
      );
    },
    onError: (error: any, _variables, context) => {
      handleEditConflict(error, workflow.id);
      if (context?.previousNodes) {
        nodesRef.current = context.previousNodes;
        setNodes(context.previousNodes);
      }
      const message = friendlyErrorMessage(error, "No se pudo actualizar el estado de los sensores.");
      toast.error(tr("No se pudieron actualizar los sensores", "Sensors could not be updated"), message);
    },
    onSettled: (_data, _error, _variables, context) => {
      setSensorToggleLoadingKeys((current) => {
        const next = new Set(current);
        next.delete("__all__");
        (context?.sensorKeys ?? []).forEach((nodeKey) => next.delete(nodeKey));
        return next;
      });
    },
  });
  const toggleSensorEnabled = useCallback(
    (nodeKey: string, enabled: boolean) => {
      if (editorReadOnly) return;
      if (activeSuperNodeId) {
        const current = superNodeNodesRef.current;
        const sensor = current.find((node) => node.id === nodeKey);
        const data = sensor?.data as SfNodeData | undefined;
        if (!data || data.type !== "sensor" || (data.config?.enabled !== false) === enabled) return;
        captureCanvasHistory();
        setSuperNodeGraph(
          current.map((node) => node.id === nodeKey
            ? { ...node, data: { ...data, config: { ...data.config, enabled } } }
            : node),
          superNodeEdgesRef.current,
        );
        return;
      }
      toggleSensorState.mutate({ nodeKey, enabled });
    },
    [activeSuperNodeId, captureCanvasHistory, editorReadOnly, setSuperNodeGraph, toggleSensorState],
  );
  const decideHumanApproval = useMutation({
    mutationFn: ({
      request,
      decision,
    }: {
      nodeKey: string;
      request: ApprovalRequest;
      decision: "approve" | "reject";
    }) => ExecutionsApi.decideApproval(
      request.execution_id,
      request.id,
      decision,
    ),
    onMutate: ({ nodeKey, decision }) => {
      setHumanApprovalDecisionByNode((current) => ({ ...current, [nodeKey]: decision }));
    },
    onSuccess: (approval) => {
      const applyDecision = (detail: ExecutionDetail | null | undefined) => {
        if (!detail || detail.id !== approval.execution_id) return detail;
        return {
          ...detail,
          approval_requests: (detail.approval_requests ?? []).map((item) =>
            item.id === approval.id ? approval : item,
          ),
        };
      };
      qc.setQueryData<ExecutionDetail>(
        ["flow-execution-detail", approval.execution_id],
        (current) => applyDecision(current) ?? current,
      );
      setStreamedFlowExecutionDetail((current) => applyDecision(current) ?? current);
      void qc.invalidateQueries({ queryKey: ["flow-execution-detail", approval.execution_id] });
      void qc.invalidateQueries({ queryKey: ["execution", approval.execution_id] });
      void qc.invalidateQueries({ queryKey: ["workflow-executions", workflow.id] });
      toast.success(
        approval.status === "approved"
          ? tr("Ejecución aprobada", "Execution approved")
          : tr("Ejecución rechazada", "Execution rejected"),
        tr("El flujo continuará automáticamente.", "The flow will continue automatically."),
      );
    },
    onError: (error) => {
      toast.error(
        tr("No se pudo registrar la decisión", "Could not save the decision"),
        friendlyErrorMessage(
          error,
          tr("Actualiza el flujo e intenta nuevamente.", "Refresh the flow and try again."),
        ),
      );
    },
    onSettled: (_approval, _error, { nodeKey }) => {
      setHumanApprovalDecisionByNode((current) => {
        if (!Object.prototype.hasOwnProperty.call(current, nodeKey)) return current;
        const next = { ...current };
        delete next[nodeKey];
        return next;
      });
    },
  });
  const handleHumanApprovalDecision = useCallback(
    (nodeKey: string, decision: "approve" | "reject") => {
      if (editorReadOnly || humanApprovalDecisionByNode[nodeKey]) return;
      const request = pendingApprovalByNodeKey.get(nodeKey);
      if (!request) {
        toast.info(
          tr("Sin solicitud pendiente", "No pending request"),
          tr("El estado se está sincronizando. Intenta nuevamente.", "The state is syncing. Try again."),
        );
        return;
      }
      if (request.required_comment) {
        setEditingNodeId(nodeKey);
        toast.info(
          tr("Comentario requerido", "Comment required"),
          tr(
            "Completa el comentario en el inspector antes de decidir.",
            "Complete the comment in the inspector before deciding.",
          ),
        );
        return;
      }
      decideHumanApproval.mutate({ nodeKey, request, decision });
    },
    [
      decideHumanApproval,
      editorReadOnly,
      humanApprovalDecisionByNode,
      pendingApprovalByNodeKey,
      toast,
      tr,
    ],
  );
  const { nodesWithValidation, superNodeNodesWithValidation } = useCanvasRuntimeNodes({
    nodes,
    superNodeNodes,
    graphIssues,
    flowExecutionNodeByKey,
    activeReuseExecutionIds,
    etlRuntimeStateByNode,
    runtimeResetFloorByNodeKey,
    localRuntimeResetNodeKeys,
    localRunPreparingNodeKeys,
    currentExecutionPendingNodeKeys,
    etlSchemaByNodeId,
    workflowSensorByNode,
    sensorToggleErrors,
    sensorToggleLoadingKeys,
    suppressHistoricalRuntimeErrors,
    runtimeStateHydrating,
    executionClockTick,
    resolveFlowNodeTiming,
    toggleSensorEnabled,
  });
  const canvasNodesWithValidation = isEditingSuperNode ? superNodeNodesWithValidation : nodesWithValidation;
  const selectedNodeIds = useMemo(
    () => canvasNodesRaw.filter((node) => node.selected).map((node) => node.id),
    [canvasNodesRaw],
  );
  const selectedCanvasEdges = useMemo(() => canvasEdgesRaw.filter((edge) => edge.selected), [canvasEdgesRaw]);
  const selectedEdgeCount = selectedCanvasEdges.length;
  const independentSelectedEdgeIds = useMemo(() => {
    const selected = new Set(selectedNodeIds);
    return selectedCanvasEdges.filter((edge) => !selected.has(edge.source) && !selected.has(edge.target)).map((edge) => edge.id);
  }, [selectedCanvasEdges, selectedNodeIds]);
  const canSetSelectedEdgeConditions = useMemo(() => {
    if (!selectedEdgeCount) return false;
    const sourceTypes = new Map(canvasNodesRaw.map((node) => [node.id, (node.data as SfNodeData).type]));
    return selectedCanvasEdges.every((edge) => canSetEdgeConditionInBulk(edge, sourceTypes.get(edge.source)));
  }, [canvasNodesRaw, selectedCanvasEdges, selectedEdgeCount]);
  const selectedSuperNodeCandidateIds = useMemo(
    () =>
      isEditingSuperNode
        ? []
        : nodes
        .filter((node) => node.selected && (node.data as SfNodeData).type !== "super_node")
        .map((node) => node.id),
    [isEditingSuperNode, nodes],
  );
  const selectedNodeCount = selectedNodeIds.length;
  const selectedSingleNodeId = selectedNodeIds.length === 1 ? selectedNodeIds[0] : null;
  const selectedRunnableNodeId = !isEditingSuperNode && selectedNodeIds.length === 1 ? selectedNodeIds[0] : null;
  const selectedRunnableNodeIds = useMemo(
    () => (!isEditingSuperNode ? selectedNodeIds : []),
    [isEditingSuperNode, selectedNodeIds],
  );
  const selectedRunnableNodeCount = selectedRunnableNodeIds.length;
  const selectedRootNode = useMemo(
    () => (!isEditingSuperNode && selectedSingleNodeId ? nodes.find((node) => node.id === selectedSingleNodeId) ?? null : null),
    [isEditingSuperNode, nodes, selectedSingleNodeId],
  );
  const selectedRootSuperNodeId =
    selectedRootNode && (selectedRootNode.data as SfNodeData).type === "super_node"
      ? selectedRootNode.id
      : null;
  const activeSuperNodeRunUntilErrors = useMemo(() => {
    if (!activeSuperNodeId) return [];
    const scope = upstreamNodeKeys(activeSuperNodeId, edges);
    if (!scope.includes(activeSuperNodeId)) scope.push(activeSuperNodeId);
    return graphErrorsForScope(graphErrors, scope);
  }, [activeSuperNodeId, edges, graphErrors]);
  const selectedRunUntilErrors = useMemo(() => {
    if (!selectedRunnableNodeId) return [];
    const scope = branchAwareRunUntilNodeKeys(selectedRunnableNodeId, nodes, edges);
    if (!scope.includes(selectedRunnableNodeId)) scope.push(selectedRunnableNodeId);
    return graphErrorsForScope(graphErrors, scope);
  }, [edges, graphErrors, nodes, selectedRunnableNodeId]);
  const selectedRunErrors = useMemo(
    () => (selectedRunnableNodeIds.length > 0 ? graphErrorsForScope(graphErrors, selectedRunnableNodeIds) : []),
    [graphErrors, selectedRunnableNodeIds],
  );
  const developmentConsole = useQuery({
    queryKey: DEVELOPMENT_CONSOLE_KEY, queryFn: DevelopmentNodesApi.console,
    enabled: Boolean(workflow.development_mode), retry: false,
    refetchOnMount: "always", refetchOnWindowFocus: "always",
  });
  const revisions = useMemo(() => developmentRevisions(workflow.development_mode,
    developmentConsole.isSuccess && developmentConsole.isFetchedAfterMount ? developmentConsole.data : undefined),
    [workflow.development_mode, developmentConsole.isSuccess, developmentConsole.isFetchedAfterMount, developmentConsole.data]);
  const paletteGroups = useMemo(() => {
    const items = DEVELOPMENT_PALETTE_GROUP.items.filter(({ type }) => revisions[type]);
    return items.length ? [...PALETTE_GROUPS, { ...DEVELOPMENT_PALETTE_GROUP, items }] : PALETTE_GROUPS;
  }, [revisions]);
  const quickConnectPalette = useMemo(() => paletteGroups.flatMap((group) => group.items), [paletteGroups]);
  const visiblePaletteGroupId = paletteGroups.some((group) => group.id === activePaletteGroupId)
    ? activePaletteGroupId : paletteGroups[0]?.id ?? "python_data";
  const visiblePaletteGroups = useMemo(() => {
    const query = paletteSearch.trim().toLowerCase();
    if (!query) return paletteGroups.filter((group) => group.id === visiblePaletteGroupId);
    return paletteGroups.map((group) => ({
      ...group,
      items: group.items.filter((item) =>
        t(item.labelKey).toLowerCase().includes(query) ||
        item.type.toLowerCase().includes(query),
      ),
    })).filter((group) => group.items.length > 0);
  }, [visiblePaletteGroupId, paletteGroups, paletteSearch, t]);

  useEffect(() => {
    if (!enableLiveCollaboration) {
      setPresenceMode(null);
      setPresenceUsers([]);
      return;
    }
    let cancelled = false;
    const sessionId = sessionIdRef.current;

    const sendHeartbeat = async () => {
      try {
        const response = await WorkflowPresenceApi.heartbeat(workflow.id, {
          session_id: sessionId,
          mode: readOnly ? "viewing" : "editing",
        });
        if (cancelled) return;
        setPresenceMode(response.current_mode);
        setPresenceUsers(response.users);
      } catch {
        if (!cancelled) {
          setPresenceMode(readOnly ? "viewing" : null);
        }
      }
    };

    sendHeartbeat();
    const interval = window.setInterval(
      sendHeartbeat,
      pollInterval(10_000, tunneledAccess ? 90_000 : 30_000),
    );
    return () => {
      cancelled = true;
      window.clearInterval(interval);
      WorkflowPresenceApi.leave(workflow.id, sessionId).catch(() => undefined);
    };
  }, [enableLiveCollaboration, readOnly, tunneledAccess, workflow.id]);

  useEffect(() => {
    if (!enableLiveCollaboration) return;
    if (tunneledAccess) return;
    const stream = openWorkflowGraphStream(workflow.id, {
      onGraph: (event) => {
        if (event.session_id === sessionIdRef.current) return;
        const remotePayload = { nodes: event.nodes, edges: event.edges, canvas_notes: event.canvas_notes ?? [] };
        const remoteSignature = graphSignature(remotePayload);
        const currentSignature = graphSignature(
          flowToPayload(nodesRef.current, edgesRef.current, canvasNotesRef.current),
        );
        if (remoteSignature === currentSignature) return;
        const hasLocalUnsavedGraph =
          currentSignature !== savedGraphSignatureRef.current ||
          autoSaveInFlightRef.current ||
          autoSaveQueuedRef.current ||
          autoSaveTimeoutRef.current !== null ||
          noteSaveInFlightRef.current ||
          noteSaveQueuedRef.current ||
          noteAutoSaveTimeoutRef.current !== null;
        if (hasLocalUnsavedGraph) {
          lastRemoteGraphSignatureRef.current = remoteSignature;
          return;
        }
        const next = graphPayloadToFlow(event.nodes, event.edges);
        const nextNotes = (event.canvas_notes ?? [])
          .map((note) => canvasNoteFromPayload(note))
          .map((note) => ({ ...note, selected: false }));
        lastRemoteGraphSignatureRef.current = remoteSignature;
        savedGraphSignatureRef.current = remoteSignature;
        savedGraphStructureSignatureRef.current = graphStructureSignature(remotePayload);
        savedCanvasNotesSignatureRef.current = canvasNotesSignature(remotePayload.canvas_notes ?? []);
        nodesRef.current = next.nodes;
        edgesRef.current = next.edges;
        canvasNotesRef.current = nextNotes;
        setNodes(next.nodes);
        setEdges(next.edges);
        setCanvasNotes(nextNotes);
        setDirty(false);
        setStructureDirty(false);
        setNotesDirty(false);
        structureTouchedRef.current = false;
        setEditingNodeId((current) =>
          current && next.nodes.some((node) => node.id === current) ? current : null,
        );
        setSubWorkflowPreviewNodeId((current) =>
          current && next.nodes.some((node) => node.id === current) ? current : null,
        );
        setActiveSuperNodeId(null);
        setSuperNodeNodes([]);
        setSuperNodeEdges([]);
        setSuperNodeNotes([]);
        superNodeNodesRef.current = [];
        superNodeEdgesRef.current = [];
        superNodeNotesRef.current = [];
        setNodeMenu((current) =>
          current && next.nodes.some((node) => node.id === current.nodeId) ? current : null,
        );
        setEdgeMenu((current) =>
          current && next.edges.some((edge) => edge.id === current.edgeId) ? current : null,
        );
        setPaneMenu(null);
        clearCanvasHistory();
      },
    });
    return () => stream.close();
  }, [enableLiveCollaboration, readOnly, tunneledAccess, workflow.id]);

  useEffect(() => {
    if (!enableLiveCollaboration) return;
    if (editorReadOnly) return;
    if (tunneledAccess) return;
    if (!graphBroadcastReadyRef.current) {
      graphBroadcastReadyRef.current = true;
      return;
    }
    const payload = flowToPayload(nodes, edges, canvasNotes);
    const signature = graphSignature(payload);
    if (signature === lastRemoteGraphSignatureRef.current) return;
    if (signature === lastBroadcastGraphSignatureRef.current) return;
    const timeout = window.setTimeout(() => {
      lastBroadcastGraphSignatureRef.current = signature;
      WorkflowPresenceApi.broadcastGraph(workflow.id, {
        session_id: sessionIdRef.current,
        ...payload,
      }).catch(() => undefined);
    }, 250);
    return () => window.clearTimeout(timeout);
  }, [canvasNotes, edges, editorReadOnly, enableLiveCollaboration, nodes, tunneledAccess, workflow.id]);

  const clearNodeRuntimeCascade = useCallback(
    (nodeKey: string, resetCount = 0, graphSnapshot?: FlowSnapshot, includeDownstream = true) => {
      if (!nodeKey || isDraft) return;
      void (async () => {
        if (graphSnapshot) {
          await persistGraphSnapshotImmediately(graphSnapshot);
        }
        return WorkflowsApi.resetNodeRuntime(workflow.id, nodeKey, {
          include_downstream: includeDownstream,
          delete_cache: true,
        });
      })()
        .then((result) => {
          const resetKeySet = new Set(result.nodes_reset);
          const deferredKeySet = new Set(result.nodes_deferred_active ?? []);
          setDeferredRuntimeResetNodeKeys((current) => {
            const next = new Set(
              [...current].filter((nodeKey) => !resetKeySet.has(nodeKey)),
            );
            deferredKeySet.forEach((nodeKey) => next.add(nodeKey));
            if (
              next.size === current.size &&
              [...next].every((nodeKey) => current.has(nodeKey))
            ) {
              return current;
            }
            return next;
          });
          if (result.nodes_reset.length > 0) {
            applyRuntimeResetToCanvas(result.nodes_reset, result.reset_execution_floor);
            resetEtlPreviewState();
          }
          qc.invalidateQueries({ queryKey: ["flow-execution-detail"] });
          qc.invalidateQueries({ queryKey: ["workflow", workflow.id] });
          qc.invalidateQueries({ queryKey: ["workflow-preflight", workflow.id] });
          qc.invalidateQueries({ queryKey: ["workflow-executions", workflow.id] });
          qc.invalidateQueries({ queryKey: ["etl-runtime-states", workflow.id] });
          qc.invalidateQueries({ queryKey: ["etl-source-schemas", workflow.id] });
          qc.invalidateQueries({ queryKey: ["recent-executions"] });
          qc.invalidateQueries({ queryKey: ["dashboard-bootstrap"] });
          if (resetCount > 0) {
            toast.warning(
              includeDownstream ? "Configuración de nodos posteriores reiniciada" : "Caché del nodo reiniciada",
              includeDownstream
                ? `${resetCount} ${resetCount === 1 ? "nodo posterior debe" : "nodos posteriores deben"} configurarse de nuevo. Archivos de caché eliminados: ${result.cache_files_deleted}.`
                : `Se limpió solo el nodo modificado. Archivos de caché eliminados: ${result.cache_files_deleted}.`,
            );
          }
        })
        .catch((error) => {
          toast.warning(
            tr("No se pudo limpiar el cache dependiente", "Failed to clear dependent cache"),
            friendlyErrorMessage(error, "Guarda el flujo e intenta reiniciar la ejecución del nodo."),
          );
        });
    },
    [applyRuntimeResetToCanvas, isDraft, persistGraphSnapshotImmediately, qc, toast, workflow.id],
  );

  const hasKnownLiveFlowExecution = concurrentRenderableFlowExecutionDetails.some(
    (detail) => LIVE_EXECUTION_STATUSES.has(detail.status),
  );
  useEffect(() => {
    if (!active || hasKnownLiveFlowExecution || deferredRuntimeResetNodeKeys.size === 0) return;
    if (deferredRuntimeResetInFlightRef.current) return;
    const requestedKeys = [...deferredRuntimeResetNodeKeys];
    deferredRuntimeResetInFlightRef.current = true;
    void WorkflowsApi.resetNodesRuntime(workflow.id, {
      node_keys: requestedKeys,
      include_downstream: false,
      delete_cache: true,
    })
      .then((result) => {
        const resetKeys = new Set(result.nodes_reset);
        const deferredKeys = new Set(result.nodes_deferred_active ?? []);
        if (resetKeys.size > 0) {
          applyRuntimeResetToCanvas(
            [...resetKeys],
            normalizeResetExecutionFloor(result.reset_execution_floor),
          );
          resetEtlPreviewState();
        }
        setDeferredRuntimeResetNodeKeys((current) => {
          const next = new Set(
            [...current].filter(
              (nodeKey) => !requestedKeys.includes(nodeKey) || deferredKeys.has(nodeKey),
            ),
          );
          deferredKeys.forEach((nodeKey) => next.add(nodeKey));
          if (
            next.size === current.size &&
            [...next].every((nodeKey) => current.has(nodeKey))
          ) {
            return current;
          }
          return next;
        });
        qc.invalidateQueries({ queryKey: ["flow-execution-detail"] });
        qc.invalidateQueries({ queryKey: ["workflow-executions", workflow.id] });
        qc.invalidateQueries({ queryKey: ["etl-runtime-states", workflow.id] });
        qc.invalidateQueries({ queryKey: ["etl-source-schemas", workflow.id] });
      })
      .catch(() => undefined)
      .finally(() => {
        deferredRuntimeResetInFlightRef.current = false;
      });
  }, [
    active,
    applyRuntimeResetToCanvas,
    deferredRuntimeResetNodeKeys,
    hasKnownLiveFlowExecution,
    normalizeResetExecutionFloor,
    qc,
    resetEtlPreviewState,
    workflow.id,
  ]);

  const setSuperNodeNoteGraph = useCallback(
    (nextNotes: CanvasNote[], persist = true) => {
      superNodeNotesRef.current = nextNotes;
      setSuperNodeNotes(nextNotes);
      if (persist) {
        persistSuperNodeGraph(superNodeNodesRef.current, superNodeEdgesRef.current, nextNotes);
      }
    },
    [persistSuperNodeGraph],
  );

  const enterSuperNode = useCallback((node: Node) => {
    const data = node.data as SfNodeData;
    if (data.type !== "super_node") return;
    const config = data.config ?? {};
    const internalNodes = Array.isArray(config.internal_nodes) ? config.internal_nodes : [];
    const internalEdges = Array.isArray(config.internal_edges) ? config.internal_edges : [];
    const internalNotes = Array.isArray(config.internal_notes) ? config.internal_notes : [];
    const next = (() => {
      try {
        return graphPayloadToFlow(internalNodes as NodeIn[], internalEdges as EdgeIn[]);
      } catch {
        return { nodes: [] as Node[], edges: [] as Edge[] };
      }
    })();
    const cleanNodes = next.nodes.map((item) => ({ ...item, selected: false }));
    const cleanEdges = next.edges.map((item) => ({ ...item, selected: false }));
    const cleanNotes = (internalNotes as CanvasNoteIn[])
      .map((item) => canvasNoteFromPayload(item))
      .map((item) => ({ ...item, selected: false }));
    setActiveSuperNodeId(node.id);
    setSuperNodeGraph(cleanNodes, cleanEdges, false, cleanNotes);
    setEditingNodeId(null);
    setSubWorkflowPreviewNodeId(null);
    closeEtlPreview();
    setNodeMenu(null);
    setEdgeMenu(null);
    setPaneMenu(null);
    clearCanvasHistory();
  }, [clearCanvasHistory, setSuperNodeGraph]);

  const exitSuperNode = useCallback(() => {
    setActiveSuperNodeId(null);
    setSuperNodeNodes([]);
    setSuperNodeEdges([]);
    setSuperNodeNotes([]);
    superNodeNodesRef.current = [];
    superNodeEdgesRef.current = [];
    superNodeNotesRef.current = [];
    setEditingNodeId(null);
    setNodeMenu(null);
    setEdgeMenu(null);
    setPaneMenu(null);
    clearCanvasHistory();
  }, [clearCanvasHistory]);

  useEffect(() => {
    if (!workspaceScope || restoredDesignScope === workspaceScope || showExecutionCanvas || isDraft || !active) return;
    setRestoredDesignScope(workspaceScope);
    if (!designContext || configurationTarget) return;
    const parent = designContext.superNodeKey
      ? nodesRef.current.find((node) => node.id === designContext.superNodeKey && (node.data as SfNodeData).type === "super_node")
      : undefined;
    const selectedKeys = new Set(designContext.selected);
    const restoreSelection = (source: Node[]) => source.map((node) => ({ ...node, selected: selectedKeys.has(node.id) }));
    if (parent) {
      enterSuperNode(parent);
      setSuperNodeGraph(restoreSelection(superNodeNodesRef.current), superNodeEdgesRef.current, false, superNodeNotesRef.current);
    } else if (!designContext.superNodeKey) {
      setNodes(restoreSelection(nodesRef.current));
    }
  }, [active, configurationTarget, designContext, enterSuperNode, isDraft, restoredDesignScope, setSuperNodeGraph, showExecutionCanvas, workspaceScope]);

  useEffect(() => {
    if (!workspaceScope || restoredDesignScope !== workspaceScope || !active || showExecutionCanvas || isDraft) return;
    const selected = selectedNodeIds.slice(0, 100);
    setDesignContext((previous) => previous?.superNodeKey === activeSuperNodeId &&
      previous.selected.length === selected.length && previous.selected.every((key, index) => key === selected[index])
      ? previous : { superNodeKey: activeSuperNodeId, selected });
  }, [active, activeSuperNodeId, isDraft, restoredDesignScope, selectedNodeIds, setDesignContext, showExecutionCanvas, workspaceScope]);

  const canConfigureReviewedNode = (key: string, path: string[], type: string | null) => {
    if (editorReadOnly || !onShowDesign || path.length > 1) return false;
    if (path.length === 0) return nodesRef.current.some((node) => node.id === key && (!type || (node.data as SfNodeData).type === type));
    const parent = nodesRef.current.find((node) => node.id === path[0]);
    const children = (parent?.data as SfNodeData | undefined)?.config?.internal_nodes;
    return Array.isArray(children) && children.some((node: NodeIn) => node.node_key === key && (!type || node.type === type));
  };
  const configureReviewedNode = (key: string, path: string[]) => {
    const parent = path.length === 1 ? nodesRef.current.find((node) => node.id === path[0]) : undefined;
    if (parent && activeSuperNodeId !== parent.id) enterSuperNode(parent);
    else if (!parent && activeSuperNodeId) exitSuperNode();
    const selectReviewedNode = (source: Node[]) => source.map((node) => ({ ...node, selected: node.id === key }));
    if (parent) {
      setSuperNodeGraph(selectReviewedNode(superNodeNodesRef.current), superNodeEdgesRef.current, false, superNodeNotesRef.current);
    } else {
      setNodes(selectReviewedNode(nodesRef.current));
    }
    setRestoredDesignScope(workspaceScope);
    onShowDesign?.();
    setConfigurationField(null);
    setEditingNodeId(key);
  };

  const lastConfigurationRequest = useRef<string>();
  const [configurationField, setConfigurationField] = useState<{ nodeKey: string; field: string } | null>(null);
  useEffect(() => {
    if (!active || editorReadOnly || !configurationTarget || lastConfigurationRequest.current === configurationTarget.requestKey) return;
    lastConfigurationRequest.current = configurationTarget.requestKey;
    const { superNodeKey, nodeKey, field } = configurationTarget;
    const parent = superNodeKey ? nodesRef.current.find((node) => node.id === superNodeKey) : null;
    if (superNodeKey && !parent) {
      toast.error(tr("El supernodo ya no está disponible en el flujo guardado.", "The supernode is no longer in the saved workflow."));
      return;
    }
    if (parent && activeSuperNodeId !== parent.id) enterSuperNode(parent);
    else if (!parent && activeSuperNodeId) exitSuperNode();
    const candidates = parent ? superNodeNodesRef.current : nodesRef.current;
    if (!candidates.some((node) => node.id === nodeKey)) {
      toast.error(tr("El nodo ya no está disponible en esta parte del flujo.", "The node is no longer available in this part of the workflow."));
      return;
    }
    onShowDesign?.();
    setConfigurationField(field ? { nodeKey, field } : null);
    setEditingNodeId(nodeKey);
  }, [active, activeSuperNodeId, configurationTarget, editorReadOnly, enterSuperNode, exitSuperNode, onShowDesign, toast, tr]);

  const onNodesChange = useCallback((changes: NodeChange[]) => {
    if (changes.some((c) => c.type === "position" && c.dragging === true)) {
      nodeDragActiveRef.current = true;
    }
    if (changes.some((c) => c.type === "position" && c.dragging === false)) {
      nodeDragActiveRef.current = false;
    }
    const removedNodeIds = new Set(
      changes
        .filter((change) => change.type === "remove")
        .map((change) => change.id),
    );
    const currentNodes = nodesRef.current;
    const currentEdges = edgesRef.current;
    const nextEdges =
      removedNodeIds.size > 0
        ? currentEdges.filter((edge) => !removedNodeIds.has(edge.source) && !removedNodeIds.has(edge.target))
        : currentEdges;
    const resetRoots =
      removedNodeIds.size > 0
        ? currentEdges
            .filter((edge) => removedNodeIds.has(edge.source) && !removedNodeIds.has(edge.target))
            .map((edge) => edge.target)
            .filter((targetId) => {
              const targetData = currentNodes.find((node) => node.id === targetId)?.data as SfNodeData | undefined;
              return acceptsEtlDatasetInput(targetData?.type);
            })
        : [];
    const affected = new Set<string>();
    resetRoots.forEach((nodeId) => {
      downstreamNodeKeys(nodeId, nextEdges, true).forEach((affectedNodeId) => affected.add(affectedNodeId));
    });
    if (
      changes.some((c) => {
        if (c.type === "select" || c.type === "position" || c.type === "dimensions") return false;
        return true;
      })
    ) {
      captureCanvasHistory();
    }
    if (removedNodeIds.size > 0) {
      edgesRef.current = nextEdges;
      setEdges(nextEdges);
      setEditingNodeId((current) => (current && removedNodeIds.has(current) ? null : current));
      setSubWorkflowPreviewNodeId((current) => (current && removedNodeIds.has(current) ? null : current));
      setActiveSuperNodeId((current) => (current && removedNodeIds.has(current) ? null : current));
      setNodeMenu((current) => (current && removedNodeIds.has(current.nodeId) ? null : current));
      setEdgeMenu((current) =>
        current && nextEdges.some((edge) => edge.id === current.edgeId) ? current : null,
      );
    }
    const changedNodes = applyNodeChanges(changes, currentNodes);
    const nextNodes = affected.size > 0
      ? resetEtlConfigsForSchemaChange(changedNodes, nextEdges, affected)
      : changedNodes;
    nodesRef.current = nextNodes;
    setNodes(nextNodes);
    resetRoots.forEach((nodeId) => clearNodeRuntimeCascade(nodeId, affected.size));
    const positionChanged = changes.some((change) => change.type === "position");
    const committedPositionChange = changes.some(
      (change) => change.type === "position" && change.dragging === false,
    );
    if (positionChanged) {
      const payload = flowToPayload(nodesRef.current, edgesRef.current, canvasNotesRef.current);
      if (graphStructureSignature(payload) !== savedGraphStructureSignatureRef.current) {
        markStructureDirty();
        scheduleAutoSave(committedPositionChange ? 120 : 700);
      }
    }
    if (
      changes.some((c) => {
        if (c.type === "select") return false;
        if (c.type === "dimensions") return false;
        if (c.type === "position") return false;
        return true;
      })
    ) {
      markStructureDirty();
    }
  }, [captureCanvasHistory, clearNodeRuntimeCascade, markStructureDirty, scheduleAutoSave]);
  const onEdgesChange = useCallback((changes: EdgeChange[]) => {
    const structural = changes.some((c) => c.type !== "select");
    if (structural) captureCanvasHistory();
    const currentEdges = edgesRef.current;
    const currentNodes = nodesRef.current;
    const nextEdges = normalizeUnionTargetEdges(applyEdgeChanges(changes, currentEdges), currentNodes);
    const resetRoots = structural
      ? datasetInputResetRootsForEdgeChange(currentEdges, nextEdges, currentNodes)
      : [];
    const affected = downstreamAffectedNodeKeys(resetRoots, nextEdges);
    const nextNodes = affected.size > 0
      ? resetEtlConfigsForSchemaChange(currentNodes, nextEdges, affected)
      : currentNodes;
    edgesRef.current = nextEdges;
    nodesRef.current = nextNodes;
    setEdges(nextEdges);
    setNodes(nextNodes);
    if (affected.size > 0) {
      const graphSnapshot = { nodes: nextNodes, edges: nextEdges, canvasNotes: canvasNotesRef.current };
      resetRoots.forEach((nodeId) => clearNodeRuntimeCascade(nodeId, affected.size, graphSnapshot));
    }
    if (structural) markStructureDirty();
  }, [captureCanvasHistory, clearNodeRuntimeCascade, markStructureDirty]);
  const connectCanvasNodes = useCallback((connection: Connection, quick?: { addedNode?: Node }): boolean => {
    if (editorReadOnly) return false;
    const currentNodes = activeSuperNodeId ? superNodeNodesRef.current : nodesRef.current;
    const currentEdges = activeSuperNodeId ? superNodeEdgesRef.current : edgesRef.current;
    const graph = connectFlowNodes(quick?.addedNode ? [...currentNodes, quick.addedNode] : currentNodes, currentEdges, connection);
    if (!graph) return false;
    const { nodes: patchedNodes, edges: nextEdges, connectedEdge } = graph;
    if (quick && (!connectedEdge || nextEdges.length !== currentEdges.length + 1
      || (connectedEdge.sourceHandle ?? null) !== (connection.sourceHandle ?? null)
      || (connectedEdge.targetHandle ?? null) !== (connection.targetHandle ?? null))) return false;
    if (activeSuperNodeId) {
      if (quick) captureCanvasHistory();
      setSuperNodeGraph(patchedNodes, nextEdges, true);
      return true;
    }
    captureCanvasHistory();
    const resetRoots = datasetInputResetRootsForEdgeChange(currentEdges, nextEdges, currentNodes);
    const affected = downstreamAffectedNodeKeys(resetRoots, nextEdges);
    const nextNodes = affected.size > 0
      ? resetEtlConfigsForSchemaChange(patchedNodes, nextEdges, affected)
      : patchedNodes;
    edgesRef.current = nextEdges;
    nodesRef.current = nextNodes;
    setEdges(nextEdges);
    setNodes(nextNodes);
    if (affected.size > 0) {
      const graphSnapshot = { nodes: nextNodes, edges: nextEdges, canvasNotes: canvasNotesRef.current };
      resetRoots.forEach((nodeId) => clearNodeRuntimeCascade(nodeId, affected.size, graphSnapshot));
    }
    markStructureDirty();
    if (quick) scheduleAutoSave(120);
    return true;
  }, [activeSuperNodeId, captureCanvasHistory, clearNodeRuntimeCascade, editorReadOnly, markStructureDirty, scheduleAutoSave, setSuperNodeGraph]);

  const onSuperNodesChange = useCallback((changes: NodeChange[]) => {
    if (!activeSuperNodeId) return;
    const removedNodeIds = new Set(
      changes
        .filter((change) => change.type === "remove")
        .map((change) => change.id),
    );
    const currentNodes = superNodeNodesRef.current;
    const currentEdges = superNodeEdgesRef.current;
    const nextEdges =
      removedNodeIds.size > 0
        ? currentEdges.filter((edge) => !removedNodeIds.has(edge.source) && !removedNodeIds.has(edge.target))
        : currentEdges;
    const nextNodes = applyNodeChanges(changes, currentNodes);
    const shouldPersist = changes.some((change) => {
      if (change.type === "select" || change.type === "dimensions") return false;
      if (change.type === "position") return change.dragging === false;
      return true;
    });
    if (removedNodeIds.size > 0) {
      setEditingNodeId((current) => (current && removedNodeIds.has(current) ? null : current));
      setNodeMenu((current) => (current && removedNodeIds.has(current.nodeId) ? null : current));
      setEdgeMenu(null);
    }
    setSuperNodeGraph(nextNodes, nextEdges, shouldPersist);
  }, [activeSuperNodeId, setSuperNodeGraph]);

  const onSuperEdgesChange = useCallback((changes: EdgeChange[]) => {
    if (!activeSuperNodeId) return;
    const structural = changes.some((change) => change.type !== "select");
    const nextEdges = normalizeUnionTargetEdges(
      applyEdgeChanges(changes, superNodeEdgesRef.current),
      superNodeNodesRef.current,
    );
    setSuperNodeGraph(superNodeNodesRef.current, nextEdges, structural);
  }, [activeSuperNodeId, setSuperNodeGraph]);

  const setSelectedEdgeCondition = useCallback((condition: EdgeIn["condition"]) => {
    if (editorReadOnly) return;
    const currentNodes = activeSuperNodeId ? superNodeNodesRef.current : nodesRef.current;
    const currentEdges = activeSuperNodeId ? superNodeEdgesRef.current : edgesRef.current;
    const nodeTypes = new Map(currentNodes.map((node) => [node.id, (node.data as SfNodeData).type]));
    const selected = currentEdges.filter((edge) => edge.selected);
    if (!selected.every((edge) => canSetEdgeConditionInBulk(edge, nodeTypes.get(edge.source)))) return;
    const changes: EdgeChange[] = selected
      .filter((edge) => conditionForFlowEdge(edge, nodeTypes.get(edge.source)) !== condition)
      .map((edge) => {
        const sourceType = nodeTypes.get(edge.source);
        const targetType = nodeTypes.get(edge.target);
        return {
          type: "replace",
          id: edge.id,
          item: {
            ...edge,
            data: cleanEdgeData(edge, condition),
            ...edgeLabelPropsForSource(condition, sourceType, targetType),
            animated: false,
            style: styleForCondition(condition, sourceType, targetType),
          },
        };
      });
    if (changes.length === 0) return;
    if (activeSuperNodeId) {
      captureCanvasHistory();
      onSuperEdgesChange(changes);
    } else {
      onEdgesChange(changes);
    }
  }, [activeSuperNodeId, captureCanvasHistory, editorReadOnly, onEdgesChange, onSuperEdgesChange]);

  const updateCanvasNote = useCallback(
    (noteId: string, patch: Partial<CanvasNote>) => {
      if (editorReadOnly) return;
      const shouldPersist = Object.keys(patch).some((key) => key !== "selected");
      if (shouldPersist) nodeDragActiveRef.current = false;
      if (activeSuperNodeId) {
        const nextNotes = superNodeNotesRef.current.map((note) =>
          note.id === noteId
            ? normalizeCanvasNote({ ...note, ...patch, id: note.id })
            : patch.selected === true
              ? { ...note, selected: false }
              : note,
        );
        setSuperNodeNoteGraph(nextNotes, shouldPersist);
        if (shouldPersist) markStructureDirty();
        return;
      }
      const nextNotes = canvasNotesRef.current.map((note) =>
        note.id === noteId
          ? normalizeCanvasNote({ ...note, ...patch, id: note.id })
          : patch.selected === true
            ? { ...note, selected: false }
            : note,
      );
      canvasNotesRef.current = nextNotes;
      setCanvasNotes(nextNotes);
      if (shouldPersist) {
        markNotesDirty();
        scheduleCanvasNoteAutoSave();
      }
    },
    [activeSuperNodeId, editorReadOnly, markNotesDirty, markStructureDirty, scheduleCanvasNoteAutoSave, setSuperNodeNoteGraph],
  );

  const deleteCanvasNote = useCallback(
    (noteId: string) => {
      if (editorReadOnly) return;
      if (activeSuperNodeId) {
        const nextNotes = superNodeNotesRef.current.filter((note) => note.id !== noteId);
        setSuperNodeNoteGraph(nextNotes, true);
        markStructureDirty();
        return;
      }
      captureCanvasHistory();
      const nextNotes = canvasNotesRef.current.filter((note) => note.id !== noteId);
      canvasNotesRef.current = nextNotes;
      setCanvasNotes(nextNotes);
      markNotesDirty();
      scheduleCanvasNoteAutoSave(150);
    },
    [activeSuperNodeId, captureCanvasHistory, editorReadOnly, markNotesDirty, markStructureDirty, scheduleCanvasNoteAutoSave, setSuperNodeNoteGraph],
  );

  const addCanvasNote = useCallback(
    (
      position: { x: number; y: number },
      frameColorOrTarget?: string | { type: "node" | "edge"; id: string },
      maybeTarget?: { type: "node" | "edge"; id: string },
    ) => {
      if (editorReadOnly) return;
      const frameColor = typeof frameColorOrTarget === "string"
        ? normalizeNoteFrameColor(frameColorOrTarget)
        : DEFAULT_NOTE_BACKGROUND;
      const target = typeof frameColorOrTarget === "string" ? maybeTarget : frameColorOrTarget;
      const activeNotes = activeSuperNodeId ? superNodeNotesRef.current : canvasNotesRef.current;
      const nextZIndex = activeNotes.reduce((max, note) => Math.max(max, note.zIndex), 0) + 1;
      const nextNote = normalizeCanvasNote({
        id: makeCanvasNoteId(),
        text: "",
        position: {
          x: Math.round(position.x * 10) / 10,
          y: Math.round(position.y * 10) / 10,
        },
        width: DEFAULT_NOTE_WIDTH,
        height: DEFAULT_NOTE_HEIGHT,
        background: frameColor,
        textColor: DEFAULT_NOTE_TEXT_COLOR,
        fontSize: 13,
        bold: false,
        italic: false,
        zIndex: nextZIndex,
        targetType: target?.type ?? null,
        targetId: target?.id ?? null,
        status: "open",
        selected: true,
      });
      const nextNotes: CanvasNote[] = [
        ...activeNotes.map((note): CanvasNote => ({ ...note, selected: false })),
        nextNote,
      ];
      if (activeSuperNodeId) {
        setSuperNodeNoteGraph(nextNotes, true);
      } else {
        captureCanvasHistory();
        canvasNotesRef.current = nextNotes;
        setCanvasNotes(nextNotes);
      }
      nodeDragActiveRef.current = false;
      setPaneMenu(null);
      setNodeMenu(null);
      setEdgeMenu(null);
      if (activeSuperNodeId) markStructureDirty();
      else markNotesDirty();
      if (!activeSuperNodeId) scheduleCanvasNoteAutoSave();
    },
    [activeSuperNodeId, captureCanvasHistory, editorReadOnly, markNotesDirty, markStructureDirty, scheduleCanvasNoteAutoSave, setSuperNodeNoteGraph],
  );

  const addLinkedCanvasNoteForNode = useCallback(
    (nodeId: string) => {
      if (editorReadOnly) return;
      const activeNodes = activeSuperNodeId ? superNodeNodesRef.current : nodesRef.current;
      const node = activeNodes.find((item) => item.id === nodeId);
      if (!node) return;
      const size = nodeVisualSize(node);
	      addCanvasNote(
	        {
	          x: node.position.x + size.width + 28,
	          y: node.position.y,
	        },
	        { type: "node", id: nodeId },
	      );
    },
    [activeSuperNodeId, addCanvasNote, editorReadOnly],
  );

  const onCanvasNotesChange = useCallback(
    (changes: NodeChange[]) => {
      if (editorReadOnly) return;
      const structural = changes.some((change) => {
        if (change.type === "select") return false;
        if (change.type === "position") return false;
        if (change.type === "dimensions") return (change as any).resizing === false;
        return true;
      });
      if (!activeSuperNodeId && structural) captureCanvasHistory();
      if (activeSuperNodeId) {
        const nextNotes = applyCanvasNoteChanges(superNodeNotesRef.current, changes);
        const shouldPersist = changes.some((change) => {
          if (change.type === "select") return false;
          if (change.type === "position") return change.dragging === false;
          if (change.type === "dimensions") return (change as any).resizing === false;
          return true;
        });
        setSuperNodeNoteGraph(nextNotes, shouldPersist);
        if (shouldPersist) markStructureDirty();
        return;
      }
      const nextNotes = applyCanvasNoteChanges(canvasNotesRef.current, changes);
      canvasNotesRef.current = nextNotes;
      setCanvasNotes(nextNotes);
      const shouldPersist = changes.some((change) => {
        if (change.type === "select") return false;
        if (change.type === "position") return change.dragging === false;
        if (change.type === "dimensions") return (change as any).resizing === false;
        return true;
      });
      if (shouldPersist) {
        markNotesDirty();
        scheduleCanvasNoteAutoSave();
      }
    },
    [activeSuperNodeId, captureCanvasHistory, editorReadOnly, markNotesDirty, markStructureDirty, scheduleCanvasNoteAutoSave, setSuperNodeNoteGraph],
  );

  const clearCanvasNoteSelection = useCallback(() => {
    if (activeSuperNodeId) {
      if (!superNodeNotesRef.current.some((note) => note.selected)) return;
      const nextNotes = superNodeNotesRef.current.map((note) =>
        note.selected ? { ...note, selected: false } : note,
      );
      setSuperNodeNoteGraph(nextNotes, false);
      return;
    }
    if (!canvasNotesRef.current.some((note) => note.selected)) return;
    const nextNotes = canvasNotesRef.current.map((note) =>
      note.selected ? { ...note, selected: false } : note,
    );
    canvasNotesRef.current = nextNotes;
    setCanvasNotes(nextNotes);
  }, [activeSuperNodeId, setSuperNodeNoteGraph]);

  const handleSelectionStart = useCallback(() => {
    selectionRectRef.current = null;
    clearCanvasNoteSelection();
  }, [clearCanvasNoteSelection]);

  const handleSelectionEnd = useCallback(() => {
    const selection = selectionRectRef.current;
    selectionRectRef.current = null;
    if (editorReadOnly || !selection) return;
    const activeNotes = activeSuperNodeId ? superNodeNotesRef.current : canvasNotesRef.current;
    const selectedNotes = activeNotes.filter((note) => canvasNoteCenterInsideSelection(note, selection));
    if (selectedNotes.length === 0) return;
    const selectedNoteIds = new Set(selectedNotes.map((note) => note.id));
    const nextNotes = activeNotes.map((note): CanvasNote => ({
      ...note,
      selected: selectedNoteIds.has(note.id),
    }));
    if (activeSuperNodeId) {
      setSuperNodeNoteGraph(nextNotes, false);
    } else {
      canvasNotesRef.current = nextNotes;
      setCanvasNotes(nextNotes);
    }
  }, [activeSuperNodeId, editorReadOnly, setSuperNodeNoteGraph]);

  const onMixedNodesChange = useCallback(
    (changes: NodeChange[]) => {
      const noteChanges = changes.filter((change) => {
        const id = nodeChangeId(change);
        return Boolean(id && isCanvasNoteNodeId(id));
      });
      const flowNodeChanges = changes.filter((change) => {
        const id = nodeChangeId(change);
        return !id || !isCanvasNoteNodeId(id);
      });
      if (flowNodeChanges.length > 0) {
        if (activeSuperNodeId) onSuperNodesChange(flowNodeChanges);
        else onNodesChange(flowNodeChanges);
      }
      if (noteChanges.length > 0) {
        onCanvasNotesChange(noteChanges);
      }
    },
    [activeSuperNodeId, onCanvasNotesChange, onNodesChange, onSuperNodesChange],
  );

  const cycleEdgeCondition = useCallback((edgeId: string) => {
    const clickedEdge = edgesRef.current.find((edge) => edge.id === edgeId);
    if (!clickedEdge) return;
    const clickedSourceType = (
      nodesRef.current.find((node) => node.id === clickedEdge.source)?.data as SfNodeData | undefined
    )?.type;
    const clickedCondition = conditionForFlowEdge(clickedEdge, clickedSourceType);
    if (nextEdgeConditionForClick(clickedCondition, clickedSourceType) === clickedCondition) return;
    captureCanvasHistory();
    setEdges((eds) =>
      eds.map((e) => {
        if (e.id !== edgeId) return e;
        const sourceType = (nodes.find((node) => node.id === e.source)?.data as SfNodeData | undefined)?.type;
        const cur = conditionForFlowEdge(e, sourceType);
        const nextCondition = nextEdgeConditionForClick(cur, sourceType);
        const targetType = (nodes.find((node) => node.id === e.target)?.data as SfNodeData | undefined)?.type;
        return {
          ...e,
          sourceHandle: sourceHandleForEdge(nextCondition, sourceType),
          data: cleanEdgeData(e, nextCondition),
          ...edgeLabelPropsForSource(nextCondition, sourceType, targetType),
          animated: false,
          style: styleForCondition(nextCondition, sourceType, targetType),
        };
      }),
    );
    markStructureDirty();
  }, [captureCanvasHistory, markStructureDirty, nodes]);

  const cycleSuperEdgeCondition = useCallback((edgeId: string) => {
    if (!activeSuperNodeId) return;
    const currentNodes = superNodeNodesRef.current;
    const clickedEdge = superNodeEdgesRef.current.find((edge) => edge.id === edgeId);
    if (!clickedEdge) return;
    const clickedSourceType = (
      currentNodes.find((node) => node.id === clickedEdge.source)?.data as SfNodeData | undefined
    )?.type;
    const clickedCondition = conditionForFlowEdge(clickedEdge, clickedSourceType);
    if (nextEdgeConditionForClick(clickedCondition, clickedSourceType) === clickedCondition) return;
    const nextEdges = superNodeEdgesRef.current.map((edge) => {
      if (edge.id !== edgeId) return edge;
      const sourceType = (currentNodes.find((node) => node.id === edge.source)?.data as SfNodeData | undefined)?.type;
      const cur = conditionForFlowEdge(edge, sourceType);
      const nextCondition = nextEdgeConditionForClick(cur, sourceType);
      const targetType = (currentNodes.find((node) => node.id === edge.target)?.data as SfNodeData | undefined)?.type;
      return {
        ...edge,
        sourceHandle: sourceHandleForEdge(nextCondition, sourceType),
        data: cleanEdgeData(edge, nextCondition),
        ...edgeLabelPropsForSource(nextCondition, sourceType, targetType),
        animated: false,
        style: styleForCondition(nextCondition, sourceType, targetType),
      };
    });
    setSuperNodeGraph(currentNodes, nextEdges, true);
  }, [activeSuperNodeId, setSuperNodeGraph]);

  const openEdgeMenu = useCallback(
    (event: React.MouseEvent, edge: Edge) => {
      if (editorReadOnly) return;
      event.preventDefault();
      const bounds = wrapperRef.current?.getBoundingClientRect();
      setNodeMenu(null);
      setPaneMenu(null);
      setEdgeMenu({
        edgeId: edge.id,
        x: event.clientX - (bounds?.left ?? 0),
        y: event.clientY - (bounds?.top ?? 0),
      });
    },
    [editorReadOnly],
  );

  const deleteEdgeFromMenu = useCallback(() => {
    if (!edgeMenu) return;
    if (activeSuperNodeId) {
      const nextEdges = normalizeUnionTargetEdges(
        superNodeEdgesRef.current.filter((edge) => edge.id !== edgeMenu.edgeId),
        superNodeNodesRef.current,
      );
      setSuperNodeGraph(superNodeNodesRef.current, nextEdges, true);
      setEdgeMenu(null);
      return;
    }
    const currentEdges = edgesRef.current;
    const currentNodes = nodesRef.current;
    const edgeToDelete = currentEdges.find((edge) => edge.id === edgeMenu.edgeId);
    const nextEdges = normalizeUnionTargetEdges(
      currentEdges.filter((edge) => edge.id !== edgeMenu.edgeId),
      currentNodes,
    );
    const targetData = edgeToDelete
      ? (currentNodes.find((node) => node.id === edgeToDelete.target)?.data as SfNodeData | undefined)
      : undefined;
    const affected =
      edgeToDelete && acceptsEtlDatasetInput(targetData?.type)
        ? downstreamNodeKeys(edgeToDelete.target, nextEdges, true)
        : [];
    captureCanvasHistory();
    edgesRef.current = nextEdges;
    setEdges(nextEdges);
    if (affected.length > 0) {
      const nextNodes = resetEtlConfigsForSchemaChange(currentNodes, nextEdges, affected);
      nodesRef.current = nextNodes;
      setNodes(nextNodes);
      clearNodeRuntimeCascade(edgeToDelete!.target, affected.length);
    }
    markStructureDirty();
    setEdgeMenu(null);
  }, [activeSuperNodeId, captureCanvasHistory, clearNodeRuntimeCascade, edgeMenu, markStructureDirty, setSuperNodeGraph]);

  const openNodeMenuAtPoint = useCallback(
    (nodeId: string, clientX: number, clientY: number) => {
      if (isCanvasNoteNodeId(nodeId)) {
        setNodeMenu(null);
        setEdgeMenu(null);
        setPaneMenu(null);
        return;
      }
      const sourceNodes = activeSuperNodeId ? superNodeNodesRef.current : nodesRef.current;
      const node = sourceNodes.find((item) => item.id === nodeId);
      const data = node?.data as SfNodeData | undefined;
      if (!node || !data) return;
      if (editorReadOnly && !isEtlNodeType(data.type)) return;
      const bounds = wrapperRef.current?.getBoundingClientRect();
      const rawX = clientX - (bounds?.left ?? 0);
      const rawY = clientY - (bounds?.top ?? 0);
      const width = bounds?.width ?? rawX;
      const height = bounds?.height ?? rawY;
      setEdgeMenu(null);
      setPaneMenu(null);
      setNodeMenu({
        nodeId,
        x: Math.max(8, Math.min(rawX, width - 238)),
        y: Math.max(8, Math.min(rawY, height - 210)),
      });
    },
    [activeSuperNodeId, editorReadOnly],
  );

  const openNodeMenu = useCallback(
    (event: React.MouseEvent, node: Node) => {
      event.preventDefault();
      openNodeMenuAtPoint(node.id, event.clientX, event.clientY);
    },
    [openNodeMenuAtPoint],
  );

  const openPaneMenu = useCallback(
    (event: MouseEvent | React.MouseEvent) => {
      if (editorReadOnly) return;
      event.preventDefault();
      const bounds = wrapperRef.current?.getBoundingClientRect();
      const rawX = event.clientX - (bounds?.left ?? 0);
      const rawY = event.clientY - (bounds?.top ?? 0);
      const width = bounds?.width ?? rawX;
      const height = bounds?.height ?? rawY;
      setNodeMenu(null);
      setEdgeMenu(null);
      setPaneMenu({
        x: Math.max(8, Math.min(rawX, width - 242)),
        y: Math.max(8, Math.min(rawY, height - 164)),
        position: screenToFlowPosition({ x: event.clientX, y: event.clientY }),
      });
    },
    [editorReadOnly, screenToFlowPosition],
  );

  const openEtlPreview = useCallback((nodeId: string, pathKey: EtlPreviewPathKey = null) => {
    const scopedNodes = activeSuperNodeId ? superNodeNodesRef.current : nodesRef.current;
    const node = scopedNodes.find((item) => item.id === nodeId);
    const data = node?.data as SfNodeData | undefined;
    if (!node || !data || !isDatasetProducerNodeType(data.type)) return;
    setNodeMenu(null);
    openManagedEtlPreview(nodeId, pathKey);
  }, [activeSuperNodeId, openManagedEtlPreview]);

  const saveDatasetTransform = useCallback((sourceKey: string, label: string, step: DatasetTransformResult) => {
    if (editorReadOnly) return false;
    const currentNodes = activeSuperNodeId ? superNodeNodesRef.current : nodesRef.current;
    const currentEdges = activeSuperNodeId ? superNodeEdgesRef.current : edgesRef.current;
    const source = currentNodes.find((node) => node.id === sourceKey);
    const sourceData = source?.data as SfNodeData | undefined;
    if (!source || !sourceData || !isDatasetProducerNodeType(sourceData.type)) return false;
    const id = makeUniqueCanvasNodeId([...nodesRef.current, ...superNodeNodesRef.current].map((node) => node.id));
    const x = source.position.x + Math.max(COMPACT_NODE_WIDTH, source.measured?.width ?? 0) + 96;
    let y = source.position.y;
    while (currentNodes.some((node) => Math.abs(node.position.x - x) < COMPACT_NODE_WIDTH && Math.abs(node.position.y - y) < COMPACT_NODE_HEIGHT)) {
      y += COMPACT_NODE_HEIGHT + 40;
    }
    const newNode: Node = {
      id, type: "dagflow", position: { x, y },
      data: { type: step.node_type, label, config: { ...cloneDefaultConfig(step.node_type), ...step.config } } as SfNodeData,
    };
    const condition = "on_success";
    const connection: Connection = {
      source: sourceKey, target: id,
      sourceHandle: sourceHandleForEdge(condition, sourceData.type, sourceData.config) ?? null, targetHandle: null,
    };
    const nextEdges: Edge[] = [...currentEdges, {
      ...connection, id: `e_${nanoid(6)}`, type: "smoothstep", data: { condition },
      ...edgeLabelPropsForSource(condition, sourceData.type, step.node_type),
      animated: false, style: styleForCondition(condition, sourceData.type, step.node_type),
    }];
    const nextNodes = patchEtlConnectionConfig([...currentNodes, newNode], connection, nextEdges);
    if (activeSuperNodeId) {
      setSuperNodeGraph(nextNodes, nextEdges);
    } else {
      captureCanvasHistory();
      nodesRef.current = nextNodes;
      edgesRef.current = nextEdges;
      setNodes(nextNodes);
      setEdges(nextEdges);
      markStructureDirty();
      scheduleAutoSave(120);
    }
    toast.success(tr("Paso agregado al flujo", "Step added to workflow"), label);
    return true;
  }, [activeSuperNodeId, captureCanvasHistory, editorReadOnly, markStructureDirty, scheduleAutoSave, setSuperNodeGraph, toast, tr]);

  const openSensorPreview = useCallback((nodeId: string) => {
    if (activeSuperNodeId) return;
    const node = nodesRef.current.find((item) => item.id === nodeId);
    const data = node?.data as SfNodeData | undefined;
    if (!node || data?.type !== "sensor") return;
    setNodeMenu(null);
    openManagedSensorPreview(nodeId);
  }, [activeSuperNodeId, openManagedSensorPreview]);

  const openLoopEndPreview = useCallback((nodeId: string) => {
    const sourceNodes = activeSuperNodeId ? superNodeNodesRef.current : nodesRef.current;
    const node = sourceNodes.find((item) => item.id === nodeId);
    const data = node?.data as SfNodeData | undefined;
    if (!node || data?.type !== "loop_end") return;
    setNodeMenu(null);
    setLoopEndPreviewNodeId(nodeId);
  }, [activeSuperNodeId]);

  const openNodeConsolePreview = useCallback((nodeId: string) => {
    const sourceNodes = activeSuperNodeId ? superNodeNodesRef.current : nodesRef.current;
    const node = sourceNodes.find((item) => item.id === nodeId);
    const data = node?.data as SfNodeData | undefined;
    if (!node || (!activeSuperNodeId && !nodeHasTerminalPreview(data?.type))) return;
    setNodeMenu(null);
    openManagedNodeConsolePreview(nodeId);
  }, [activeSuperNodeId, openManagedNodeConsolePreview]);

  const applyNodeDeletion = useCallback((nodeIds: string[], reconnect: boolean, edgeIds: string[] = []) => {
    if (editorReadOnly) return;
    const currentNodes = activeSuperNodeId ? superNodeNodesRef.current : nodesRef.current;
    const currentEdges = activeSuperNodeId ? superNodeEdgesRef.current : edgesRef.current;
    const requestedNodes = new Set(nodeIds);
    const selected = new Set(currentNodes.filter((node) => requestedNodes.has(node.id)).map((node) => node.id));
    const removedEdgeIds = new Set(edgeIds);
    const remainingExplicitEdges = currentEdges.filter((edge) => !removedEdgeIds.has(edge.id));
    if (selected.size === 0) {
      const changes: EdgeChange[] = currentEdges
        .filter((edge) => removedEdgeIds.has(edge.id))
        .map((edge) => ({ type: "remove", id: edge.id }));
      if (changes.length === 0) return;
      if (activeSuperNodeId) {
        captureCanvasHistory();
        onSuperEdgesChange(changes);
      } else {
        onEdgesChange(changes);
      }
      setEdgeMenu(null);
      return;
    }
    const deletionPlan = reconnect ? planNodeDeletion(currentNodes, remainingExplicitEdges, selected) : null;
    const bridges = deletionPlan?.bridge
      ? [deletionPlan.bridge, ...(deletionPlan.tailBridge ? [deletionPlan.tailBridge] : [])]
      : [];
    if (deletionPlan?.bridge) deletionPlan.additionalNodeIds.forEach((id) => selected.add(id));
    const remainingNodes = currentNodes.filter((node) => !selected.has(node.id));
    const remainingEdges = remainingExplicitEdges.filter((edge) => !selected.has(edge.source) && !selected.has(edge.target));
    let nextEdges = remainingEdges;
    const newConnections: { connection: Connection; edgeId: string }[] = [];
    const newEdges: Edge[] = [];
    for (const bridge of bridges) {
      const sourceData = currentNodes.find((node) => node.id === bridge.incoming.source)?.data as SfNodeData | undefined;
      const targetData = currentNodes.find((node) => node.id === bridge.outgoing.target)?.data as SfNodeData | undefined;
      const condition = conditionForFlowEdge(bridge.incoming, sourceData?.type);
      const connection: Connection = {
        source: bridge.incoming.source,
        sourceHandle: bridge.incoming.sourceHandle ?? sourceHandleForEdge(condition, sourceData?.type, sourceData?.config ?? {}) ?? null,
        target: bridge.outgoing.target,
        targetHandle: bridge.outgoing.targetHandle ?? targetHandleForEtlEdge({
          source_node_key: bridge.incoming.source,
          target_node_key: bridge.outgoing.target,
          condition,
          label: null,
        }, targetData?.type, targetData?.config ?? {}, 0) ?? null,
      };
      const newEdge = {
        ...connection,
        id: `e_${nanoid(8)}`,
        type: "smoothstep",
        pathOptions: edgePathOptions(),
        data: { condition },
        ...edgeLabelPropsForSource(condition, sourceData?.type, targetData?.type),
        animated: false,
        style: styleForCondition(condition, sourceData?.type, targetData?.type),
      } as Edge;
      newEdges.push(newEdge);
      newConnections.push({ connection, edgeId: newEdge.id });
    }
    if (newEdges.length > 0 || removedEdgeIds.size > 0) {
      nextEdges = normalizeUnionTargetEdges([...remainingEdges, ...newEdges], remainingNodes);
    }
    let nextNodes = remainingNodes;
    for (const { connection, edgeId } of newConnections) {
      connection.targetHandle = nextEdges.find((edge) => edge.id === edgeId)?.targetHandle ?? connection.targetHandle;
      const targetType = (remainingNodes.find((node) => node.id === connection.target)?.data as SfNodeData | undefined)?.type;
      nextNodes = acceptsEtlDatasetInput(targetType)
        ? patchEtlConnectionConfig(nextNodes, connection, nextEdges)
        : patchLoopStartDatasetConfig(nextNodes, connection, nextEdges);
    }
    const boundaryTargets = [...new Set(currentEdges
      .filter((edge) => (selected.has(edge.source) || removedEdgeIds.has(edge.id)) && !selected.has(edge.target))
      .map((edge) => edge.target))];
    const resetRoots = boundaryTargets
      .filter((targetId) => acceptsEtlDatasetInput((currentNodes.find((node) => node.id === targetId)?.data as SfNodeData | undefined)?.type));
    const affected = new Set<string>();
    resetRoots.forEach((targetId) => {
      downstreamNodeKeys(targetId, nextEdges, true).forEach((affectedNodeId) => affected.add(affectedNodeId));
    });
    if (affected.size > 0) nextNodes = resetEtlConfigsForSchemaChange(nextNodes, nextEdges, affected);
    for (const bridge of bridges) nextNodes = compactAfterNodeDeletion(nextNodes, nextEdges, bridge, currentNodes);
    const runtimeAffected = new Set<string>();
    boundaryTargets.forEach((targetId) => {
      downstreamNodeKeys(targetId, nextEdges, true).forEach((nodeId) => runtimeAffected.add(nodeId));
    });
    if (runtimeAffected.size > 0) nextNodes = nextNodes.map((node) => runtimeAffected.has(node.id)
      ? { ...node, data: clearCanvasNodeRuntimeData(node.data as SfNodeData) }
      : node);
    if (activeSuperNodeId) {
      if (removedEdgeIds.size > 0) captureCanvasHistory();
      setSuperNodeGraph(nextNodes, nextEdges, true);
    } else {
      captureCanvasHistory();
      nodesRef.current = nextNodes;
      edgesRef.current = nextEdges;
      setNodes(nextNodes);
      setEdges(nextEdges);
      const snapshot = { nodes: nextNodes, edges: nextEdges, canvasNotes: canvasNotesRef.current };
      boundaryTargets.forEach((targetId) => clearNodeRuntimeCascade(targetId, resetRoots.includes(targetId) ? affected.size : 0, snapshot));
      markStructureDirty();
    }
    setEditingNodeId((current) => (current && selected.has(current) ? null : current));
    setSubWorkflowPreviewNodeId((current) => (current && selected.has(current) ? null : current));
    setNodeMenu(null);
    setEdgeMenu(null);
  }, [activeSuperNodeId, captureCanvasHistory, clearNodeRuntimeCascade, editorReadOnly, markStructureDirty, onEdgesChange, onSuperEdgesChange, setSuperNodeGraph]);

  const requestNodeDeletion = useCallback((nodeIds: string[], edgeIds: string[] = []) => {
    if (editorReadOnly) return;
    const currentNodes = activeSuperNodeId ? superNodeNodesRef.current : nodesRef.current;
    const currentEdges = activeSuperNodeId ? superNodeEdgesRef.current : edgesRef.current;
    const requestedNodes = new Set(nodeIds);
    const requestedEdges = new Set(edgeIds);
    const validIds = currentNodes.filter((node) => requestedNodes.has(node.id)).map((node) => node.id);
    const validEdgeIds = currentEdges.filter((edge) => requestedEdges.has(edge.id)).map((edge) => edge.id);
    if (validIds.length === 0 && validEdgeIds.length === 0) return;
    if (validEdgeIds.length > 0 || planNodeDeletion(currentNodes, currentEdges, new Set(validIds)).hasExternalConnections) {
      setPendingNodeDeletion({ nodeIds: validIds, edgeIds: validEdgeIds, scopeId: activeSuperNodeId });
      setNodeMenu(null);
      return;
    }
    applyNodeDeletion(validIds, false);
  }, [activeSuperNodeId, applyNodeDeletion, editorReadOnly]);

  const deleteNodeFromMenu = useCallback(() => {
    if (nodeMenu) requestNodeDeletion([nodeMenu.nodeId]);
  }, [nodeMenu, requestNodeDeletion]);

  const clearSelection = useCallback(() => {
    if (activeSuperNodeId) {
      setSuperNodeGraph(
        superNodeNodesRef.current.map((node) => (node.selected ? { ...node, selected: false } : node)),
        superNodeEdgesRef.current.map((edge) => (edge.selected ? { ...edge, selected: false } : edge)),
        false,
        superNodeNotesRef.current.map((note) => (note.selected ? { ...note, selected: false } : note)),
      );
      return;
    }
    setNodes((nds) =>
      nds.map((node) => (node.selected ? { ...node, selected: false } : node)),
    );
    setEdges((eds) =>
      eds.map((edge) => (edge.selected ? { ...edge, selected: false } : edge)),
    );
    setCanvasNotes((notes) => {
      const nextNotes = notes.map((note) => (note.selected ? { ...note, selected: false } : note));
      canvasNotesRef.current = nextNotes;
      return nextNotes;
    });
  }, [activeSuperNodeId, setSuperNodeGraph]);

  const openCreateSuperNodeDialog = useCallback(() => {
    if (editorReadOnly || selectedSuperNodeCandidateIds.length < 2) return;
    setSuperNodeNameDraft("");
    setSuperNodeCreateSelectionIds(selectedSuperNodeCandidateIds);
  }, [editorReadOnly, selectedSuperNodeCandidateIds]);

  const closeCreateSuperNodeDialog = useCallback(() => {
    setSuperNodeNameDraft("");
    setSuperNodeCreateSelectionIds([]);
  }, []);

  const createSuperNodeFromSelection = useCallback((rawName: string, candidateIds: string[]) => {
    if (editorReadOnly || candidateIds.length < 2) return;
    const selectedSet = new Set(candidateIds);
    const selectedNodes = nodesRef.current.filter((node) => selectedSet.has(node.id));
    if (selectedNodes.length < 2) return;
    const name = rawName.trim() || "Nuevo super nodo";
    const bounds = selectionBounds(selectedNodes);
    const id = `super_${nanoid(8)}`;
    const minX = Math.min(...selectedNodes.map((node) => node.position.x));
    const minY = Math.min(...selectedNodes.map((node) => node.position.y));
    const internalNodes = flowToPayload(
      selectedNodes.map((node) => ({
        ...node,
        position: {
          x: Math.round((node.position.x - minX + 40) * 10) / 10,
          y: Math.round((node.position.y - minY + 40) * 10) / 10,
        },
        selected: false,
      })),
      [],
    ).nodes;
    const currentEdges = edgesRef.current;
    const internalFlowEdges = currentEdges.filter((edge) => selectedSet.has(edge.source) && selectedSet.has(edge.target));
    const internalEdges = flowToPayload(selectedNodes, internalFlowEdges).edges;
    const nodeTypeById = new Map(nodesRef.current.map((node) => [node.id, (node.data as SfNodeData).type]));
    const rewiredEdges = new Map<string, Edge>();
    const addRewiredEdge = (
      source: string,
      target: string,
      condition: EdgeIn["condition"],
      sourceType?: NodeType,
      targetType?: NodeType,
    ) => {
      if (source === target) return;
      const key = `${source}->${target}:${condition}`;
      if (rewiredEdges.has(key)) return;
      rewiredEdges.set(key, {
        id: `e_${nanoid(6)}`,
        source,
        target,
        sourceHandle: sourceHandleForEdge(condition, sourceType),
        type: "smoothstep",
        pathOptions: edgePathOptions(),
        data: { condition },
        ...edgeLabelPropsForSource(condition, sourceType, targetType),
        animated: false,
        style: styleForCondition(condition, sourceType, targetType),
      } as Edge);
    };
    for (const edge of currentEdges) {
      if (selectedSet.has(edge.source) || selectedSet.has(edge.target)) continue;
      rewiredEdges.set(edge.id, edge);
    }
    for (const edge of currentEdges) {
      const condition = conditionForFlowEdge(edge, nodeTypeById.get(edge.source));
      if (!selectedSet.has(edge.source) && selectedSet.has(edge.target)) {
        addRewiredEdge(edge.source, id, condition, nodeTypeById.get(edge.source), "super_node");
      }
      if (selectedSet.has(edge.source) && !selectedSet.has(edge.target)) {
        addRewiredEdge(id, edge.target, condition, "super_node", nodeTypeById.get(edge.target));
      }
    }
    const superNode: Node = {
      id,
      type: "dagflow",
      position: {
        x: Math.round((bounds.x + bounds.width / 2 - 110) * 10) / 10,
        y: Math.round((bounds.y + bounds.height / 2 - 55) * 10) / 10,
      },
      selected: true,
      data: {
        label: name,
        type: "super_node",
        config: {
          internal_nodes: internalNodes,
          internal_edges: internalEdges,
          internal_notes: [],
        },
        description: "",
        max_retries: 0,
        retry_delay_seconds: 0,
        retry_backoff_multiplier: 1,
        retry_max_delay_seconds: 0,
        retry_jitter_seconds: 0,
        pool_id: null,
        pool_slots: 1,
        queue_id: null,
        timeout_seconds: 0,
        sla_seconds: 0,
        deadline_seconds: 0,
      } as SfNodeData,
    };
    captureCanvasHistory();
    setEdges([...rewiredEdges.values()]);
    setNodes((nds) => [
      ...nds
        .filter((node) => !selectedSet.has(node.id))
        .map((node) => ({ ...node, selected: false })),
      superNode,
    ]);
    setNodeMenu(null);
    setEdgeMenu(null);
    setSuperNodeNameDraft("");
    setSuperNodeCreateSelectionIds([]);
    markStructureDirty();
  }, [captureCanvasHistory, editorReadOnly, markStructureDirty]);

  const handleCreateSuperNodeSubmit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      createSuperNodeFromSelection(superNodeNameDraft, superNodeCreateSelectionIds);
    },
    [createSuperNodeFromSelection, superNodeCreateSelectionIds, superNodeNameDraft],
  );

  const extractSuperNodeContents = useCallback(
    (superNodeId: string) => {
      if (editorReadOnly || activeSuperNodeId) return;
      const currentNodes = nodesRef.current;
      const currentEdges = edgesRef.current;
      const superNode = currentNodes.find((node) => node.id === superNodeId);
      const superData = superNode?.data as SfNodeData | undefined;
      if (!superNode || superData?.type !== "super_node") return;

      const config = superData.config ?? {};
      const rawInternalNodes = Array.isArray(config.internal_nodes) ? config.internal_nodes : [];
      const rawInternalEdges = Array.isArray(config.internal_edges) ? config.internal_edges : [];
      const rawInternalNotes = Array.isArray(config.internal_notes) ? config.internal_notes : [];
      if (rawInternalNodes.length === 0) {
        toast.warning(tr("Super nodo vacío", "Empty super node"), tr("No hay contenido interno para extraer.", "There is no internal content to extract."));
        setNodeMenu(null);
        return;
      }

      let internalFlow: { nodes: Node[]; edges: Edge[] };
      try {
        internalFlow = graphPayloadToFlow(rawInternalNodes as NodeIn[], rawInternalEdges as EdgeIn[]);
      } catch {
        toast.error(tr("No se pudo extraer", "Could not extract"), tr("El contenido interno del super nodo no se pudo leer.", "The internal content of the super node could not be read."));
        setNodeMenu(null);
        return;
      }
      if (internalFlow.nodes.length === 0) {
        toast.warning(tr("Super nodo vacío", "Empty super node"), tr("No hay contenido interno para extraer.", "There is no internal content to extract."));
        setNodeMenu(null);
        return;
      }
      const internalNotes = (rawInternalNotes as CanvasNoteIn[])
        .map((note) => canvasNoteFromPayload(note))
        .map((note) => ({ ...note, selected: false }));

      const existingIds = new Set(currentNodes.filter((node) => node.id !== superNodeId).map((node) => node.id));
      const reservedIds = new Set(existingIds);
      const nodeKeyMap = new Map<string, string>();
      for (const node of internalFlow.nodes) {
        let nextId = node.id;
        while (reservedIds.has(nextId)) {
          nextId = makeCanvasNodeId();
        }
        nodeKeyMap.set(node.id, nextId);
        reservedIds.add(nextId);
      }

      const contentLefts = [
        ...internalFlow.nodes.map((node) => node.position.x),
        ...internalNotes.map((note) => note.position.x),
      ];
      const contentTops = [
        ...internalFlow.nodes.map((node) => node.position.y),
        ...internalNotes.map((note) => note.position.y),
      ];
      const contentRights = [
        ...internalFlow.nodes.map((node) => node.position.x + nodeVisualSize(node).width),
        ...internalNotes.map((note) => note.position.x + note.width),
      ];
      const contentBottoms = [
        ...internalFlow.nodes.map((node) => node.position.y + nodeVisualSize(node).height),
        ...internalNotes.map((note) => note.position.y + note.height),
      ];
      const minX = Math.min(...contentLefts);
      const minY = Math.min(...contentTops);
      const maxX = Math.max(...contentRights);
      const maxY = Math.max(...contentBottoms);
      const superSize = nodeVisualSize(superNode);
      const origin = {
        x: Math.round((superNode.position.x + superSize.width / 2 - (maxX - minX) / 2) * 10) / 10,
        y: Math.round((superNode.position.y + superSize.height / 2 - (maxY - minY) / 2) * 10) / 10,
      };

      const extractedNodes = internalFlow.nodes.map((node) => {
        const data = node.data as SfNodeData;
        return {
          ...node,
          id: nodeKeyMap.get(node.id) ?? node.id,
          selected: true,
          position: {
            x: Math.round((origin.x + node.position.x - minX) * 10) / 10,
            y: Math.round((origin.y + node.position.y - minY) * 10) / 10,
          },
          data: {
            ...data,
            config: remapNodeReferences(cloneConfig(data.config ?? {}), nodeKeyMap) as Record<string, unknown>,
          } as SfNodeData,
        };
      });
      const reservedNoteIds = new Set(canvasNotesRef.current.map((note) => note.id));
      const extractedNotes = internalNotes.map((note) => {
        let noteId = note.id;
        while (reservedNoteIds.has(noteId)) noteId = makeCanvasNoteId();
        reservedNoteIds.add(noteId);
        return normalizeCanvasNote({
          ...note,
          id: noteId,
          selected: true,
          position: {
            x: Math.round((origin.x + note.position.x - minX) * 10) / 10,
            y: Math.round((origin.y + note.position.y - minY) * 10) / 10,
          },
        });
      });

      const extractedNodeIds = new Set(extractedNodes.map((node) => node.id));
      const internalTypeById = new Map(internalFlow.nodes.map((node) => [node.id, (node.data as SfNodeData).type]));
      const extractedTypeById = new Map(extractedNodes.map((node) => [node.id, (node.data as SfNodeData).type]));
      const extractedConfigById = new Map(extractedNodes.map((node) => [node.id, (node.data as SfNodeData).config ?? {}]));
      const incomingOrdinalByTarget = new Map<string, number>();
      const makeCanvasEdge = (source: string, target: string, condition: EdgeIn["condition"]): Edge => {
        const sourceType = extractedTypeById.get(source) ?? (currentNodes.find((node) => node.id === source)?.data as SfNodeData | undefined)?.type;
        const targetType = extractedTypeById.get(target) ?? (currentNodes.find((node) => node.id === target)?.data as SfNodeData | undefined)?.type;
        const targetConfig = extractedConfigById.get(target) ?? (currentNodes.find((node) => node.id === target)?.data as SfNodeData | undefined)?.config ?? {};
        const incomingOrdinal = incomingOrdinalByTarget.get(target) ?? 0;
        incomingOrdinalByTarget.set(target, incomingOrdinal + 1);
        const edgeIn: EdgeIn = {
          source_node_key: source,
          target_node_key: target,
          condition,
          label: null,
        };
        return {
          id: `e_${nanoid(6)}`,
          source,
          target,
          sourceHandle: sourceHandleForEdge(condition, sourceType),
          targetHandle: targetHandleForEtlEdge(edgeIn, targetType, targetConfig, incomingOrdinal),
          type: "smoothstep",
          pathOptions: edgePathOptions(),
          data: { condition },
          ...edgeLabelPropsForSource(condition, sourceType, targetType),
          animated: false,
          style: styleForCondition(condition, sourceType, targetType),
        } as Edge;
      };

      const remappedInternalEdges = internalFlow.edges
        .map((edge) => {
          const source = nodeKeyMap.get(edge.source);
          const target = nodeKeyMap.get(edge.target);
          if (!source || !target) return null;
          return makeCanvasEdge(source, target, conditionForFlowEdge(edge, internalTypeById.get(edge.source)));
        })
        .filter((edge): edge is Edge => Boolean(edge));

      const internalTargets = new Set(remappedInternalEdges.map((edge) => edge.target));
      const internalSources = new Set(remappedInternalEdges.map((edge) => edge.source));
      const entryIds = extractedNodes
        .map((node) => node.id)
        .filter((id) => !internalTargets.has(id));
      const exitIds = extractedNodes
        .map((node) => node.id)
        .filter((id) => !internalSources.has(id));
      const effectiveEntryIds = entryIds.length > 0 ? entryIds : [...extractedNodeIds];
      const effectiveExitIds = exitIds.length > 0 ? exitIds : [...extractedNodeIds];

      const incomingRootEdges = currentEdges.filter((edge) => edge.target === superNodeId);
      const outgoingRootEdges = currentEdges.filter((edge) => edge.source === superNodeId);
      const remainingEdges = currentEdges.filter((edge) => edge.source !== superNodeId && edge.target !== superNodeId);
      const rewiredEdges: Edge[] = [];
      for (const edge of incomingRootEdges) {
        const sourceType = (currentNodes.find((node) => node.id === edge.source)?.data as SfNodeData | undefined)?.type;
        const condition = conditionForFlowEdge(edge, sourceType);
        for (const entryId of effectiveEntryIds) {
          if (edge.source !== entryId) rewiredEdges.push(makeCanvasEdge(edge.source, entryId, condition));
        }
      }
      for (const edge of outgoingRootEdges) {
        const condition = conditionForFlowEdge(edge, "super_node");
        for (const exitId of effectiveExitIds) {
          if (exitId !== edge.target) rewiredEdges.push(makeCanvasEdge(exitId, edge.target, condition));
        }
      }

      let nextNodes: Node[] = [
        ...currentNodes
          .filter((node) => node.id !== superNodeId)
          .map((node) => ({ ...node, selected: false })),
        ...extractedNodes,
      ];
      const nextEdges = [...remainingEdges, ...remappedInternalEdges, ...rewiredEdges];
      for (const edge of [...remappedInternalEdges, ...rewiredEdges]) {
        nextNodes = patchEtlConnectionConfig(nextNodes, {
          source: edge.source,
          target: edge.target,
          sourceHandle: edge.sourceHandle ?? null,
          targetHandle: edge.targetHandle ?? null,
        } as Connection, nextEdges);
      }

      captureCanvasHistory();
      setNodes(nextNodes);
      setEdges(nextEdges);
      if (extractedNotes.length > 0) {
        const nextNotes: CanvasNote[] = [
          ...canvasNotesRef.current.map((note): CanvasNote => ({ ...note, selected: false })),
          ...extractedNotes,
        ];
        canvasNotesRef.current = nextNotes;
        setCanvasNotes(nextNotes);
      }
      setEditingNodeId(null);
      setSubWorkflowPreviewNodeId(null);
      setNodeMenu(null);
      setEdgeMenu(null);
      markStructureDirty();
      toast.success(tr("Contenido extraído", "Content extracted"), tr(`${extractedNodes.length} nodo(s) regresaron al canvas principal.`, `${extractedNodes.length} node(s) returned to the main canvas.`));
    },
    [activeSuperNodeId, captureCanvasHistory, editorReadOnly, markStructureDirty, toast],
  );

  const deleteCanvasSelection = useCallback(() => {
    requestNodeDeletion(selectedNodeIds, independentSelectedEdgeIds);
  }, [independentSelectedEdgeIds, requestNodeDeletion, selectedNodeIds]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Delete" && event.key !== "Backspace") return;
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (isTypingTarget(event.target)) return;
      if (showExecutionCanvas) {
        if (active) event.preventDefault();
        return;
      }
      if (!active || editorReadOnly || pendingNodeDeletion || (!selectedNodeCount && !selectedEdgeCount)) return;
      event.preventDefault();
      event.stopPropagation();
      deleteCanvasSelection();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [active, deleteCanvasSelection, editorReadOnly, pendingNodeDeletion, selectedEdgeCount, selectedNodeCount, showExecutionCanvas]);

  const applyDuplicatedCanvasGraph = useCallback((duplicated: DuplicatedGraphElements) => {
    if (activeSuperNodeId) {
      setSuperNodeGraph(duplicated.nodes, duplicated.edges, true);
      return;
    }

    captureCanvasHistory();
    nodesRef.current = duplicated.nodes;
    edgesRef.current = duplicated.edges;
    setNodes(duplicated.nodes);
    setEdges(duplicated.edges);
    setNodeMenu(null);
    setEdgeMenu(null);
    setPaneMenu(null);
    markStructureDirty();

    const graphSnapshot: FlowSnapshot = {
      nodes: duplicated.nodes,
      edges: duplicated.edges,
      canvasNotes: canvasNotesRef.current,
    };
    setDuplicateSavePending(true);
    void persistGraphSnapshotImmediately(
      graphSnapshot,
      "No se pudieron guardar los nodos duplicados.",
    )
      .catch((error) => {
        toast.warning(
          tr("Duplicado pendiente de guardar", "Duplicate pending save"),
          friendlyErrorMessage(error, "El duplicado quedó en el canvas, pero no recibió ID real todavía. Intenta guardar de nuevo."),
        );
      })
      .finally(() => {
        setDuplicateSavePending(false);
      });
  }, [
    activeSuperNodeId,
    captureCanvasHistory,
    markStructureDirty,
    persistGraphSnapshotImmediately,
    setSuperNodeGraph,
    toast,
  ]);

  const duplicateSelectedNodes = useCallback(() => {
    if (editorReadOnly || duplicateSavePending || selectedNodeIds.length === 0) return;
    const currentNodes = activeSuperNodeId ? superNodeNodesRef.current : nodesRef.current;
    const currentEdges = activeSuperNodeId ? superNodeEdgesRef.current : edgesRef.current;
    const reservedNodeIds = activeSuperNodeId
      ? nodesRef.current.map((node) => node.id)
      : superNodeNodesRef.current.map((node) => node.id);
    const duplicated = duplicateSelectedGraphElements(currentNodes, currentEdges, selectedNodeIds, reservedNodeIds);
    if (!duplicated) return;
    applyDuplicatedCanvasGraph(duplicated);
  }, [
    activeSuperNodeId,
    applyDuplicatedCanvasGraph,
    duplicateSavePending,
    editorReadOnly,
    selectedNodeIds,
  ]);

  const copySelectedNodesToCanvasClipboard = useCallback(() => {
    if (editorReadOnly || selectedNodeIds.length === 0) return false;
    const currentNodes = activeSuperNodeId ? superNodeNodesRef.current : nodesRef.current;
    const currentEdges = activeSuperNodeId ? superNodeEdgesRef.current : edgesRef.current;
    const graph = copySelectedGraphElements(currentNodes, currentEdges, selectedNodeIds);
    if (!graph) return false;
    canvasClipboardRef.current = { graph, pasteCount: 0 };
    toast.info(
      selectedNodeIds.length > 1 ? tr("Nodos copiados", "Nodes copied") : tr("Nodo copiado", "Node copied"),
      tr(`${selectedNodeIds.length} nodo(s) listo(s) para pegar en el canvas.`, `${selectedNodeIds.length} node(s) ready to paste onto the canvas.`),
    );
    return true;
  }, [activeSuperNodeId, editorReadOnly, selectedNodeIds, toast]);

  const pasteNodesFromCanvasClipboard = useCallback(() => {
    const clipboard = canvasClipboardRef.current;
    if (editorReadOnly || duplicateSavePending || !clipboard) return false;
    const currentNodes = activeSuperNodeId ? superNodeNodesRef.current : nodesRef.current;
    const currentEdges = activeSuperNodeId ? superNodeEdgesRef.current : edgesRef.current;
    const reservedNodeIds = activeSuperNodeId
      ? nodesRef.current.map((node) => node.id)
      : superNodeNodesRef.current.map((node) => node.id);
    const nextPasteCount = clipboard.pasteCount + 1;
    const duplicated = pasteGraphClipboardElements(
      currentNodes,
      currentEdges,
      clipboard.graph,
      reservedNodeIds,
      48 * nextPasteCount,
    );
    if (!duplicated) return false;
    clipboard.pasteCount = nextPasteCount;
    applyDuplicatedCanvasGraph(duplicated);
    toast.success(
      duplicated.duplicatedNodeIds.length > 1 ? tr("Nodos pegados", "Nodes pasted") : tr("Nodo pegado", "Node pasted"),
      tr(`${duplicated.duplicatedNodeIds.length} nodo(s) agregado(s) con IDs nuevos.`, `${duplicated.duplicatedNodeIds.length} node(s) added with new IDs.`),
    );
    return true;
  }, [activeSuperNodeId, applyDuplicatedCanvasGraph, duplicateSavePending, editorReadOnly, toast]);

  useEffect(() => {
    canvasClipboardRef.current = null;
  }, [workflow.id]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      const modifier = event.ctrlKey || event.metaKey;
      if (!modifier || event.altKey || event.shiftKey || event.repeat || (key !== "c" && key !== "v")) return;
      if (isTypingTarget(event.target) || showExecutionCanvas) return;

      const handled = key === "c"
        ? copySelectedNodesToCanvasClipboard()
        : pasteNodesFromCanvasClipboard();
      if (!handled) return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [copySelectedNodesToCanvasClipboard, pasteNodesFromCanvasClipboard, showExecutionCanvas]);

  const applyAutoLayout = useCallback(() => {
    const activeNodes = activeSuperNodeId ? superNodeNodesRef.current : nodes;
    const activeEdges = activeSuperNodeId ? superNodeEdgesRef.current : edges;
    if (editorReadOnly || activeNodes.length === 0) return;
    const nextPositions = layoutFlowNodes(activeNodes, activeEdges);
    const moved = activeNodes.some((node) => {
      const position = nextPositions.get(node.id);
      return Boolean(position && (position.x !== node.position.x || position.y !== node.position.y));
    });
    if (!activeSuperNodeId && moved) captureCanvasHistory();
    if (activeSuperNodeId) {
      if (moved) {
        setSuperNodeGraph(
          activeNodes.map((node) => ({
            ...node,
            position: nextPositions.get(node.id) ?? node.position,
          })),
          activeEdges,
          true,
        );
      }
      window.setTimeout(() => fitView({ padding: 0.25, duration: 260, maxZoom: CANVAS_FIT_VIEW_MAX_ZOOM }), 50);
      return;
    }
    setNodes((nds) =>
      nds.map((node) => ({
        ...node,
        position: nextPositions.get(node.id) ?? node.position,
      })),
    );
    if (moved) markStructureDirty();
    window.setTimeout(() => fitView({ padding: 0.25, duration: 260, maxZoom: CANVAS_FIT_VIEW_MAX_ZOOM }), 50);
  }, [activeSuperNodeId, captureCanvasHistory, edges, editorReadOnly, fitView, markStructureDirty, nodes, setSuperNodeGraph]);

  const autoLayout = useCallback(() => {
    applyAutoLayout();
  }, [applyAutoLayout]);

  const paletteInsertionTargetAtPoint = useCallback((type: NodeType, clientX: number, clientY: number) => {
    const activeNodes = activeSuperNodeId ? superNodeNodesRef.current : nodesRef.current;
    const activeEdges = activeSuperNodeId ? superNodeEdgesRef.current : edgesRef.current;
    const edgeId = insertionEdgeAtClientPoint(
      wrapperRef.current, clientX, clientY, new Set(activeEdges.map((edge) => edge.id)),
    );
    const edge = activeEdges.find((item) => item.id === edgeId);
    return edge && canInsertPaletteNodeOnEdge(type, edge, activeNodes, Boolean(activeSuperNodeId)) ? edgeId : null;
  }, [activeSuperNodeId]);
  const trackPaletteDragAtPoint = useCallback((clientX: number, clientY: number) => {
    const type = paletteDragTypeRef.current;
    const bounds = wrapperRef.current?.getBoundingClientRect();
    if (!type || !bounds) return false;
    if (clientX < bounds.left || clientX > bounds.right || clientY < bounds.top || clientY > bounds.bottom) {
      paletteLastHoverRef.current = null;
      setPaletteInsertionEdgeId(null);
      return false;
    }
    const edgeId = paletteInsertionTargetAtPoint(type, clientX, clientY);
    paletteLastHoverRef.current = { edgeId, x: clientX, y: clientY };
    setPaletteInsertionEdgeId((current) => current === edgeId ? current : edgeId);
    return true;
  }, [paletteInsertionTargetAtPoint]);
  const onDragOver = useCallback((e: React.DragEvent) => {
    if (!trackPaletteDragAtPoint(e.clientX, e.clientY)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
  }, [trackPaletteDragAtPoint]);
  const onDragLeave = useCallback((e: React.DragEvent) => {
    if (e.relatedTarget instanceof globalThis.Node && wrapperRef.current?.contains(e.relatedTarget)) return;
    const bounds = wrapperRef.current?.getBoundingClientRect();
    if (!bounds || e.clientX < bounds.left || e.clientX > bounds.right || e.clientY < bounds.top || e.clientY > bounds.bottom) {
      paletteLastHoverRef.current = null;
      setPaletteInsertionEdgeId(null);
    }
  }, []);
  const applyCanvasInsertion = useCallback((insertion: { nodes: Node[]; edges: Edge[] }, targetId: string, quick = false) => {
    if (activeSuperNodeId) {
      if (quick) captureCanvasHistory();
      setSuperNodeGraph(insertion.nodes, insertion.edges, true);
      return;
    }
    captureCanvasHistory();
    nodesRef.current = insertion.nodes;
    edgesRef.current = insertion.edges;
    setNodes(insertion.nodes);
    setEdges(insertion.edges);
    clearNodeRuntimeCascade(targetId, 1, { ...insertion, canvasNotes: canvasNotesRef.current });
    markStructureDirty();
    scheduleAutoSave(120);
  }, [activeSuperNodeId, captureCanvasHistory, clearNodeRuntimeCascade, markStructureDirty, scheduleAutoSave, setSuperNodeGraph]);
  const addNodeFromPalette = useCallback(
    (type: NodeType, position: { x: number; y: number }, insertionEdgeId?: string | null, port?: QuickConnectPort): boolean => {
      if (editorReadOnly) return false;
      const experimental = DEVELOPMENT_PALETTE_GROUP.items.some(item => item.type === type);
      if (experimental && !revisions[type]) return false;
      if (activeSuperNodeId && type === "super_node") {
        toast.warning(tr("Super nodo anidado no disponible", "Nested super node not available"), tr("Crea el super nodo en el canvas principal y abre su flujo interno.", "Create the super node on the main canvas and open its internal workflow."));
        return false;
      }
      const id = makeUniqueCanvasNodeId([
        ...nodesRef.current.map((node) => node.id),
        ...superNodeNodesRef.current.map((node) => node.id),
      ]);
      const config = cloneDefaultConfig(type);
      if (experimental) config.development_revision = revisions[type];
      if (activeSuperNodeId && type === "sensor") config.enabled = true;
      const newNode: Node = {
        id,
        type: "dagflow",
        position,
        data: {
          label: t(NODE_META[type]?.labelKey ?? "node.python_project"),
          type,
          config,
          max_retries: 0,
          retry_delay_seconds: 0,
          retry_backoff_multiplier: 1,
          retry_max_delay_seconds: 0,
          retry_jitter_seconds: 0,
          pool_id: null,
          pool_slots: 1,
          queue_id: null,
          timeout_seconds: 0,
          sla_seconds: 0,
          deadline_seconds: 0,
        } as SfNodeData,
      };
      const currentNodes = activeSuperNodeId ? superNodeNodesRef.current : nodesRef.current;
      const currentEdges = activeSuperNodeId ? superNodeEdgesRef.current : edgesRef.current;
      if (insertionEdgeId) {
        const targetId = currentEdges.find((edge) => edge.id === insertionEdgeId)?.target;
        const insertion = insertPaletteNodeOnEdge(currentNodes, currentEdges, newNode, insertionEdgeId);
        if (!targetId || !insertion) return false;
        applyCanvasInsertion(insertion, targetId, Boolean(port));
        return true;
      }
      if (port) {
        const connection = quickPortConnection(port, newNode, currentEdges);
        return Boolean(connection && connectCanvasNodes(connection, { addedNode: newNode }));
      }
      const nextNodes = currentNodes.concat(newNode);
      if (activeSuperNodeId) {
        setSuperNodeGraph(nextNodes, currentEdges, true);
        return true;
      }
      captureCanvasHistory();
      nodesRef.current = nextNodes;
      setNodes(nextNodes);
      markStructureDirty();
      scheduleAutoSave(120);
      return true;
    },
    [activeSuperNodeId, applyCanvasInsertion, captureCanvasHistory, connectCanvasNodes, editorReadOnly, markStructureDirty, revisions, scheduleAutoSave, setSuperNodeGraph, t, toast],
  );
  const onQuickConnectChoose = useCallback((port: QuickConnectPort, choice: QuickConnectChoice) => {
    if (editorReadOnly) return false;
    const currentNodes = activeSuperNodeId ? superNodeNodesRef.current : nodesRef.current;
    const currentEdges = activeSuperNodeId ? superNodeEdgesRef.current : edgesRef.current;
    const context = quickConnectContext(port, currentNodes, currentEdges);
    let connected = false;
    if (context && choice.kind === "new" && canQuickConnectNewNode(choice.type, context, currentNodes, isEditingSuperNode)) {
      const { origin, insertion } = context;
      const size = nodeVisualSize(origin);
      const position = findOpenPaletteNodePosition({
        x: origin.position.x + (port.direction === "source" ? size.width + 72 : -DEFAULT_NODE_WIDTH - 72),
        y: origin.position.y,
      }, currentNodes);
      connected = addNodeFromPalette(choice.type, position, insertion?.id, port);
    } else if (context && choice.kind === "existing") {
      const node = quickConnectExistingNodes(port, currentNodes, currentEdges, isEditingSuperNode, context).find((item) => item.id === choice.nodeId);
      if (node && context.insertion) {
        const insertion = insertExistingNodeOnEdge(currentNodes, currentEdges, node.id, context.insertion.id, isEditingSuperNode);
        if (insertion) {
          applyCanvasInsertion(insertion, context.insertion.target, true);
          connected = true;
        }
      } else if (node) {
        const connection = quickPortConnection(port, node, currentEdges);
        connected = Boolean(connection && connectCanvasNodes(connection, {}));
      }
    }
    if (!connected) toast.warning(tr("Conexión no disponible", "Connection unavailable"),
      tr("Revisa el puerto o elige otro nodo.", "Check the port or choose another node."));
    return connected;
  }, [activeSuperNodeId, addNodeFromPalette, applyCanvasInsertion, connectCanvasNodes, editorReadOnly, isEditingSuperNode, toast, tr]);
  const dropPaletteNodeAtPoint = useCallback(
    (type: NodeType | null, clientX: number, clientY: number) => {
      if (editorReadOnly || paletteDropHandledRef.current || !type) return false;
      const bounds = wrapperRef.current?.getBoundingClientRect();
      if (!bounds || clientX < bounds.left || clientX > bounds.right || clientY < bounds.top || clientY > bounds.bottom) return false;
      paletteDropHandledRef.current = true;
      const lastHover = paletteLastHoverRef.current;
      const insertionEdgeId = paletteInsertionTargetAtPoint(type, clientX, clientY)
        ?? (lastHover && Math.hypot(clientX - lastHover.x, clientY - lastHover.y) < 36 ? lastHover.edgeId : null);
      paletteLastHoverRef.current = null;
      setPaletteInsertionEdgeId(null);
      const point = screenToFlowPosition({ x: clientX, y: clientY });
      addNodeFromPalette(type, insertionEdgeId ? {
        x: point.x - COMPACT_NODE_WIDTH / 2,
        y: point.y - COMPACT_NODE_HEIGHT / 2,
      } : point, insertionEdgeId);
      return true;
    },
    [addNodeFromPalette, editorReadOnly, paletteInsertionTargetAtPoint, screenToFlowPosition],
  );
  const onDrop = useCallback((e: React.DragEvent) => {
    const type = (e.dataTransfer.getData("application/dagflow-type") || paletteDragTypeRef.current) as NodeType | null;
    if (dropPaletteNodeAtPoint(type, e.clientX, e.clientY)) e.preventDefault();
  }, [dropPaletteNodeAtPoint]);
  useEffect(() => {
    if (editorReadOnly) return;
    // Safari can dispatch native drag events over SVG edges without reaching
    // React Flow's drag handlers. Listen at document capture level as well.
    const onDocumentDragOver = (event: DragEvent) => {
      if (!trackPaletteDragAtPoint(event.clientX, event.clientY)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    };
    const onDocumentDrop = (event: DragEvent) => {
      const type = (event.dataTransfer?.getData("application/dagflow-type") || paletteDragTypeRef.current) as NodeType | null;
      if (dropPaletteNodeAtPoint(type, event.clientX, event.clientY)) event.preventDefault();
    };
    document.addEventListener("dragover", onDocumentDragOver, true);
    document.addEventListener("drop", onDocumentDrop, true);
    return () => {
      document.removeEventListener("dragover", onDocumentDragOver, true);
      document.removeEventListener("drop", onDocumentDrop, true);
    };
  }, [dropPaletteNodeAtPoint, editorReadOnly, trackPaletteDragAtPoint]);
  const onPaletteNodeDragEnd = useCallback((e: React.DragEvent) => {
    const type = paletteDragTypeRef.current;
    const hover = paletteLastHoverRef.current;
    const needsWebkitFallback = !paletteDropHandledRef.current
      && e.dataTransfer.dropEffect !== "none" && type && hover?.edgeId;
    paletteDragTypeRef.current = null;
    paletteLastHoverRef.current = null;
    paletteDropHandledRef.current = false;
    setPaletteInsertionEdgeId(null);
    // WebKit can deliver dragover and dragend without a drop event over the
    // SVG canvas. Escape is delivered as keyup *after* dragend in WebKit, so
    // defer this fallback briefly to distinguish cancellation from release.
    if (needsWebkitFallback && type && hover?.edgeId) {
      const pending = { cancelled: false };
      pendingPaletteDropRef.current = pending;
      const cancelOnEscape = (event: KeyboardEvent) => {
        if (event.key === "Escape") pending.cancelled = true;
      };
      window.addEventListener("keydown", cancelOnEscape, true);
      window.addEventListener("keyup", cancelOnEscape, true);
      window.setTimeout(() => {
        window.removeEventListener("keydown", cancelOnEscape, true);
        window.removeEventListener("keyup", cancelOnEscape, true);
        if (pendingPaletteDropRef.current === pending) pendingPaletteDropRef.current = null;
        if (pending.cancelled) return;
        const point = screenToFlowPosition({ x: hover.x, y: hover.y });
        addNodeFromPalette(type, {
          x: point.x - COMPACT_NODE_WIDTH / 2,
          y: point.y - COMPACT_NODE_HEIGHT / 2,
        }, hover.edgeId);
      }, 100);
    }
  }, [addNodeFromPalette, screenToFlowPosition]);
  const onPaletteNodeAdd = useCallback(
    (type: NodeType) => {
      if (editorReadOnly) return;
      const bounds = wrapperRef.current?.getBoundingClientRect();
      if (!bounds) return;
      const center = screenToFlowPosition({
        x: bounds.left + bounds.width / 2,
        y: bounds.top + bounds.height / 2,
      });
      const anchor = {
        x: center.x - DEFAULT_NODE_WIDTH / 2,
        y: center.y - DEFAULT_NODE_HEIGHT / 2,
      };
      const activeNodes = activeSuperNodeId ? superNodeNodesRef.current : nodesRef.current;
      addNodeFromPalette(type, findOpenPaletteNodePosition(anchor, activeNodes));
    },
    [activeSuperNodeId, addNodeFromPalette, editorReadOnly, screenToFlowPosition],
  );

  const onNodeDoubleClick = useCallback((_: React.MouseEvent, n: Node) => {
    setEdgeMenu(null);
    setNodeMenu(null);
    setPaneMenu(null);
    if (isCanvasNoteNodeId(n.id)) return;
    const data = n.data as SfNodeData;
    if (data.type === "sub_workflow") {
      setSubWorkflowPreviewNodeId(n.id);
      return;
    }
    if (data.type === "super_node" && !activeSuperNodeId) {
      enterSuperNode(n);
      return;
    }
    if (editorReadOnly) return;
    setEditingNodeId(n.id);
  }, [activeSuperNodeId, editorReadOnly, enterSuperNode]);

  const existingNodeInsertionTarget = useCallback((draggedNode: Node, clientX: number, clientY: number, draggedNodes?: Node[]) => {
    if (draggedNodes && draggedNodes.length > 1) return null;
    const activeNodes = activeSuperNodeId ? superNodeNodesRef.current : nodesRef.current;
    const activeEdges = activeSuperNodeId ? superNodeEdgesRef.current : edgesRef.current;
    const eligibleIds = new Set(activeEdges
      .filter((edge) => canInsertExistingNodeOnEdge(draggedNode.id, edge, activeNodes, activeEdges, Boolean(activeSuperNodeId)))
      .map((edge) => edge.id));
    if (eligibleIds.size === 0) return null;
    const element = Array.from(wrapperRef.current?.querySelectorAll<HTMLElement>(".react-flow__node[data-id]") ?? [])
      .find((item) => item.dataset.id === draggedNode.id);
    const bounds = element?.getBoundingClientRect();
    const points = bounds
      ? [{ x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 }, { x: clientX, y: clientY }]
      : [{ x: clientX, y: clientY }];
    for (const point of points) {
      const edgeId = insertionEdgeAtClientPoint(wrapperRef.current, point.x, point.y, eligibleIds, 26, draggedNode.id);
      if (edgeId) return { edgeId, ...point };
    }
    return null;
  }, [activeSuperNodeId]);

  const onNodeDragStart = useCallback((_: React.MouseEvent, draggedNode?: Node) => {
    if (editorReadOnly) return;
    nodeDragActiveRef.current = true;
    nodeInsertionHoverRef.current = null;
    setPaletteInsertionEdgeId(null);
    if (activeSuperNodeId) return;
    nodeDragStartSnapshotRef.current = cloneCanvasSnapshot(nodesRef.current, edgesRef.current, canvasNotesRef.current);
    canvasNoteGroupDragRef.current = null;
    if (!draggedNode) return;
    const activeNodes = activeSuperNodeId ? superNodeNodesRef.current : nodesRef.current;
    const activeNotes = activeSuperNodeId ? superNodeNotesRef.current : canvasNotesRef.current;
    if (isCanvasNoteNodeId(draggedNode.id)) {
      const draggedNote = activeNotes.find((note) => note.id === draggedNode.id);
      if (!draggedNote) return;
      const selectedNotes = activeNotes.filter((note) => note.selected || note.id === draggedNode.id);
      const selectedNodes = activeNodes.filter((node) => node.selected);
      if (selectedNotes.length + selectedNodes.length <= 1) return;
      canvasNoteGroupDragRef.current = {
        anchorId: draggedNode.id,
        anchorStart: { ...draggedNote.position },
        nodes: selectedNodes.map((node) => ({ id: node.id, position: { ...node.position } })),
        notes: selectedNotes.map((note) => ({ id: note.id, position: { ...note.position } })),
      };
      return;
    }
    const sourceNode = activeNodes.find((node) => node.id === draggedNode.id);
    const sourceIsSelected = Boolean(sourceNode?.selected ?? draggedNode.selected);
    const selectedNotes = activeNotes.filter((note) => note.selected);
    if (!sourceIsSelected || selectedNotes.length === 0) return;
    canvasNoteGroupDragRef.current = {
      anchorId: draggedNode.id,
      anchorStart: { ...(sourceNode?.position ?? draggedNode.position) },
      nodes: [],
      notes: selectedNotes.map((note) => ({ id: note.id, position: { ...note.position } })),
    };
  }, [activeSuperNodeId, editorReadOnly]);

  const onNodeDrag = useCallback((event: React.MouseEvent, draggedNode?: Node, draggedNodes?: Node[]) => {
    if (!editorReadOnly && draggedNode && !isCanvasNoteNodeId(draggedNode.id)) {
      const target = existingNodeInsertionTarget(draggedNode, event.clientX, event.clientY, draggedNodes);
      nodeInsertionHoverRef.current = target
        ? { edgeId: target.edgeId, pointerX: event.clientX, pointerY: event.clientY }
        : null;
      setPaletteInsertionEdgeId((current) => current === target?.edgeId ? current : target?.edgeId ?? null);
    }
    if (activeSuperNodeId) return;
    const group = canvasNoteGroupDragRef.current;
    if (editorReadOnly || !group || !draggedNode || draggedNode.id !== group.anchorId) return;
    const dx = draggedNode.position.x - group.anchorStart.x;
    const dy = draggedNode.position.y - group.anchorStart.y;
    if (group.notes.length > 0) {
      const nextNotes = canvasNotesRef.current.map((note) => {
        const start = group.notes.find((item) => item.id === note.id);
        if (!start) return note;
        return {
          ...note,
          position: {
            x: Math.round((start.position.x + dx) * 10) / 10,
            y: Math.round((start.position.y + dy) * 10) / 10,
          },
        };
      });
      canvasNotesRef.current = nextNotes;
      setCanvasNotes(nextNotes);
    }
    if (group.nodes.length > 0) {
      const nextNodes = nodesRef.current.map((node) => {
        const start = group.nodes.find((item) => item.id === node.id);
        if (!start) return node;
        return {
          ...node,
          position: {
            x: Math.round((start.position.x + dx) * 10) / 10,
            y: Math.round((start.position.y + dy) * 10) / 10,
          },
        };
      });
      nodesRef.current = nextNodes;
      setNodes(nextNodes);
    }
  }, [activeSuperNodeId, editorReadOnly, existingNodeInsertionTarget]);

  const onNodeDragStop = useCallback((event: React.MouseEvent, draggedNode?: Node, draggedNodes?: Node[]) => {
    if (editorReadOnly) return;
    nodeDragActiveRef.current = false;
    canvasNoteGroupDragRef.current = null;
    const lastInsertionHover = nodeInsertionHoverRef.current;
    nodeInsertionHoverRef.current = null;
    setPaletteInsertionEdgeId(null);
    if (activeSuperNodeId) {
      if (draggedNode && !isCanvasNoteNodeId(draggedNode.id)) {
        const target = existingNodeInsertionTarget(draggedNode, event.clientX, event.clientY, draggedNodes);
        const edgeId = target?.edgeId ?? (lastInsertionHover
          && Math.hypot(event.clientX - lastInsertionHover.pointerX, event.clientY - lastInsertionHover.pointerY) < 32
          ? lastInsertionHover.edgeId : null);
        if (edgeId) {
          const insertion = insertExistingNodeOnEdge(
            superNodeNodesRef.current, superNodeEdgesRef.current, draggedNode.id, edgeId, true,
          );
          if (insertion) setSuperNodeGraph(insertion.nodes, insertion.edges, true);
        }
      }
      return;
    }
    const previous = nodeDragStartSnapshotRef.current;
    nodeDragStartSnapshotRef.current = null;
    if (!previous) return;
    const finalDraggedNodes = (draggedNodes && draggedNodes.length > 0 ? draggedNodes : draggedNode ? [draggedNode] : [])
      .filter((node) => !isCanvasNoteNodeId(node.id));
    if (finalDraggedNodes.length > 0) {
      const finalById = new Map(finalDraggedNodes.map((node) => [node.id, node] as const));
      const nextNodes = nodesRef.current.map((node) => {
        const finalNode = finalById.get(node.id);
        if (!finalNode) return node;
        const finalPositionAbsolute = (finalNode as any).positionAbsolute;
        return {
          ...node,
          position: finalNode.position,
          ...(finalPositionAbsolute ? { positionAbsolute: finalPositionAbsolute } : {}),
        };
      });
      nodesRef.current = nextNodes;
      setNodes(nextNodes);
    }
    if (finalDraggedNodes.length === 1) {
      const dragged = finalDraggedNodes[0];
      const target = existingNodeInsertionTarget(dragged, event.clientX, event.clientY, finalDraggedNodes);
      const edgeId = target?.edgeId ?? (lastInsertionHover
        && Math.hypot(event.clientX - lastInsertionHover.pointerX, event.clientY - lastInsertionHover.pointerY) < 32
        ? lastInsertionHover.edgeId : null);
      if (edgeId) {
        const original = edgesRef.current.find((edge) => edge.id === edgeId);
        const insertion = insertExistingNodeOnEdge(nodesRef.current, edgesRef.current, dragged.id, edgeId);
        if (insertion) {
          nodesRef.current = insertion.nodes;
          edgesRef.current = insertion.edges;
          setNodes(insertion.nodes);
          setEdges(insertion.edges);
          if (original) {
            const graphSnapshot = { nodes: insertion.nodes, edges: insertion.edges, canvasNotes: canvasNotesRef.current };
            clearNodeRuntimeCascade(original.target, 1, graphSnapshot);
          }
        }
      }
    }
    const before = canvasSnapshotSignature(previous);
    const currentPayload = flowToPayload(nodesRef.current, edgesRef.current, canvasNotesRef.current);
    const after = graphSignature(currentPayload);
    if (before === after) return;
    captureCanvasHistory(previous);
    const previousPayload = flowToPayload(previous.nodes, previous.edges, previous.canvasNotes);
    const structureMoved = graphStructureSignature(previousPayload) !== graphStructureSignature(currentPayload);
    const notesMoved = canvasNotesSignature(previousPayload.canvas_notes) !== canvasNotesSignature(currentPayload.canvas_notes);
    if (structureMoved) {
      markStructureDirty();
      scheduleAutoSave(120);
    }
    if (notesMoved) {
      markNotesDirty();
      scheduleCanvasNoteAutoSave();
    }
  }, [activeSuperNodeId, canvasSnapshotSignature, captureCanvasHistory, clearNodeRuntimeCascade, editorReadOnly, existingNodeInsertionTarget, markNotesDirty, markStructureDirty, scheduleAutoSave, scheduleCanvasNoteAutoSave, setSuperNodeGraph]);

  const renameCanvasNode = useCallback(
    (nodeId: string, nextLabel: string) => {
      if (editorReadOnly) return;
      const label = nextLabel.replace(/\s+/g, " ").trim();
      if (!label) return;
      if (activeSuperNodeId) {
        const currentNodes = superNodeNodesRef.current;
        const currentNode = currentNodes.find((node) => node.id === nodeId);
        if (!currentNode || (currentNode.data as SfNodeData).label === label) return;
        const nextNodes = currentNodes.map((node) =>
          node.id === nodeId
            ? { ...node, data: { ...(node.data as SfNodeData), label } }
            : node,
        );
        setSuperNodeGraph(nextNodes, superNodeEdgesRef.current, true);
        return;
      }
      const currentNodes = nodesRef.current;
      const currentNode = currentNodes.find((node) => node.id === nodeId);
      if (!currentNode || (currentNode.data as SfNodeData).label === label) return;
      captureCanvasHistory();
      const nextNodes = currentNodes.map((node) =>
        node.id === nodeId
          ? { ...node, data: { ...(node.data as SfNodeData), label } }
          : node,
      );
      nodesRef.current = nextNodes;
      setNodes(nextNodes);
      markStructureDirty();
      scheduleAutoSave(160);
    },
    [
      activeSuperNodeId,
      captureCanvasHistory,
      editorReadOnly,
      markStructureDirty,
      scheduleAutoSave,
      setSuperNodeGraph,
    ],
  );

  const runNodeActionRef = useRef<(nodeId: string) => void>(() => undefined);
  const resetNodeActionRef = useRef<(nodeId: string) => void>(() => undefined);
  const handleNodeQuickAction = useCallback(
    (
      nodeId: string,
      action: "execute" | "reset" | "preview" | "report" | "terminal" | "configure" | "more",
      point?: { clientX: number; clientY: number },
    ) => {
      const sourceNodes = activeSuperNodeId ? superNodeNodesRef.current : nodesRef.current;
      const node = sourceNodes.find((item) => item.id === nodeId);
      const data = node?.data as SfNodeData | undefined;
      if (!node || !data) return;
      if (action === "execute") {
        runNodeActionRef.current(nodeId);
        return;
      }
      if (action === "reset") {
        resetNodeActionRef.current(nodeId);
        return;
      }
      if (action === "more") {
        const fallbackBounds = wrapperRef.current?.getBoundingClientRect();
        openNodeMenuAtPoint(
          nodeId,
          point?.clientX ?? (fallbackBounds?.left ?? 0) + 24,
          point?.clientY ?? (fallbackBounds?.top ?? 0) + 24,
        );
        return;
      }
      if (action === "configure") {
        setNodeMenu(null);
        setEditingNodeId(nodeId);
        return;
      }
      if (action === "terminal") {
        openNodeConsolePreview(nodeId);
        return;
      }
      if (action === "report") {
        openEtlPreview(nodeId, "report_path");
        return;
      }
      if (data.type === "sensor") {
        openSensorPreview(nodeId);
        return;
      }
      if (data.type === "loop_end") {
        openLoopEndPreview(nodeId);
        return;
      }
      openEtlPreview(
        nodeId,
        ["etl_model_backtesting", "etl_data_quality_profile"].includes(data.type)
          ? "output_path"
          : null,
      );
    },
    [
      activeSuperNodeId,
      openEtlPreview,
      openLoopEndPreview,
      openNodeConsolePreview,
      openNodeMenuAtPoint,
      openSensorPreview,
    ],
  );

  const activeCanvasNotes = isEditingSuperNode ? superNodeNotes : canvasNotes;
  const activeCanvasNoteNodes = useMemo(
    () =>
      activeCanvasNotes.map((note) =>
        canvasNoteToReactFlowNode(note, editorReadOnly, updateCanvasNote, deleteCanvasNote),
      ),
    [activeCanvasNotes, deleteCanvasNote, editorReadOnly, updateCanvasNote],
  );
  const interactiveCanvasNodes = useMemo(
    () =>
      canvasNodesWithValidation.map((node) => {
        const data = node.data as SfNodeData;
        const approval = data.type === "human_approval"
          ? pendingApprovalByNodeKey.get(node.id)
          : undefined;
        return {
          ...node,
          data: {
            ...data,
            read_only: editorReadOnly,
            on_node_rename: renameCanvasNode,
            on_node_action: handleNodeQuickAction,
            ...(data.type === "human_approval"
              ? {
                  human_approval_pending: Boolean(approval),
                  human_approval_requires_comment: approval?.required_comment === true,
                  human_approval_decision_loading: humanApprovalDecisionByNode[node.id] ?? null,
                  on_human_approval_decision: handleHumanApprovalDecision,
                }
              : {}),
          } as SfNodeData,
        };
      }),
    [
      canvasNodesWithValidation,
      editorReadOnly,
      handleHumanApprovalDecision,
      handleNodeQuickAction,
      humanApprovalDecisionByNode,
      pendingApprovalByNodeKey,
      renameCanvasNode,
    ],
  );
  const reactFlowNodes = useMemo(
    () => [...activeCanvasNoteNodes, ...interactiveCanvasNodes],
    [activeCanvasNoteNodes, interactiveCanvasNodes],
  );
  const handleCanvasViewLevelChange = useCallback((level: "overview" | "work" | "detail") => {
    lastCanvasViewLevelRef.current = level;
    if (editorReadOnly || immersiveMode || interactiveCanvasNodes.length < 12) return;
    if (level !== "overview") paletteOverviewOverrideRef.current = false;
    if (level === "overview" && paletteOverviewOverrideRef.current) return;
    if (level === "overview" && !paletteCollapsed) {
      paletteAutoCollapsedRef.current = true;
      setPaletteCollapsed(true);
      return;
    }
    if (level !== "overview" && paletteAutoCollapsedRef.current) {
      paletteAutoCollapsedRef.current = false;
      setPaletteCollapsed(false);
    }
  }, [editorReadOnly, immersiveMode, interactiveCanvasNodes.length, paletteCollapsed, setPaletteCollapsed]);
  const handlePaletteCollapsedChange = useCallback<Dispatch<SetStateAction<boolean>>>((value) => {
    paletteAutoCollapsedRef.current = false;
    setPaletteCollapsed((current) => {
      const next = typeof value === "function" ? value(current) : value;
      if (lastCanvasViewLevelRef.current === "overview" && !next) {
        paletteOverviewOverrideRef.current = true;
      }
      return next;
    });
  }, [setPaletteCollapsed]);
  const canvasEdges = useMemo(
    () => {
      const runtimeByNodeId = new Map(
        interactiveCanvasNodes.map((node) => [node.id, node.data as SfNodeData] as const),
      );
      const statusByNodeId = new Map(
        interactiveCanvasNodes.map((node) => [
          node.id,
          String(
            node.data.flow_execution_visual_status ??
            node.data.flow_execution_status ??
            "",
          ),
        ] as const),
      );
      const hasExecutionFocus = [...statusByNodeId.values()].some((status) =>
        ACTIVE_EXECUTION_NODE_STATUSES.has(status),
      );
      const framedNodeIds = new Set<string>();
      const selectedFrames = activeCanvasNotes.filter((note) => note.selected);
      if (selectedFrames.length > 0) {
        for (const node of interactiveCanvasNodes) {
          const size = nodeVisualSize(node);
          const centerX = node.position.x + size.width / 2;
          const centerY = node.position.y + size.height / 2;
          if (selectedFrames.some((note) => (
            centerX >= note.position.x &&
            centerX <= note.position.x + note.width &&
            centerY >= note.position.y &&
            centerY <= note.position.y + note.height
          ))) {
            framedNodeIds.add(node.id);
          }
        }
      }
      const selectedNodeIdSet = new Set(selectedNodeIds);
      const hoverNodeIdSet = hoveredCanvasNodeId
        && interactiveCanvasNodes.some((node) => node.id === hoveredCanvasNodeId)
        ? new Set([hoveredCanvasNodeId])
        : new Set<string>();
      const lineageFocusNodeIds = selectedNodeIdSet.size > 0 ? selectedNodeIdSet : hoverNodeIdSet;
      const focusedLineageEdgeIds = selectedFrames.length === 0
        ? lineageEdgeIds(
            canvasEdgesRaw.map((edge) => ({ id: edge.id, source: edge.source, target: edge.target })),
            lineageFocusNodeIds,
          )
        : new Set<string>();
      const hasFrameFocus = selectedFrames.length > 0 && framedNodeIds.size > 0;
      const hasNodeFocus = selectedFrames.length === 0 && lineageFocusNodeIds.size > 0;
      const hasSelectionFocus = hasFrameFocus || hasNodeFocus;
      return canvasEdgesRaw.map((edge) => {
        const targetData = runtimeByNodeId.get(edge.target);
        const targetStatus = String(
          targetData?.flow_execution_visual_status ??
          targetData?.flow_execution_status ??
          "",
        );
        const executionActive = ["queued", "running", "checking"].includes(targetStatus);
        const sourceStatus = statusByNodeId.get(edge.source) ?? "";
        const routeHighlighted = edge.selected || (hasSelectionFocus
          ? hasFrameFocus
            ? edgeBelongsToFocusedSelection(edge.source, edge.target, framedNodeIds)
            : focusedLineageEdgeIds.has(edge.id)
          : hasExecutionFocus
            ? executionActive || (EXECUTION_ROUTE_NODE_STATUSES.has(sourceStatus) && EXECUTION_ROUTE_NODE_STATUSES.has(targetStatus))
            : false);
        const deemphasized = (hasSelectionFocus || hasExecutionFocus) && !routeHighlighted;
        return {
        ...edge,
        type: edge.type === "straight" || edge.type === STRAIGHT_EDGE_TYPE
          ? STRAIGHT_EDGE_TYPE
          : edge.type === "step" || edge.type === STEP_EDGE_TYPE
            ? STEP_EDGE_TYPE
            : SMART_EDGE_TYPE,
        pathOptions: edgeRoutingOptions(),
        data: { ...(edge.data ?? {}), executionActive, routeHighlighted, deemphasized },
        style: {
          ...(edge.style ?? {}),
          opacity: deemphasized ? 0.24 : 1,
          ...(routeHighlighted
            ? { strokeWidth: Math.max(3.1, Number(edge.style?.strokeWidth ?? 0)) }
            : {}),
        },
      };
      });
    },
    [activeCanvasNotes, canvasEdgesRaw, hoveredCanvasNodeId, interactiveCanvasNodes, selectedNodeIds],
  );

  const save = useMutation({
    mutationFn: () => {
      return saveEditorGraph(flowToPayload(nodes, edges, canvasNotes));
    },
    onSuccess: (savedWorkflow) => {
      syncPersistedNodeIdsFromWorkflow(savedWorkflow);
      const payload = flowToPayload(nodes, edges, canvasNotes);
      savedGraphSignatureRef.current = graphSignature(payload);
      savedGraphStructureSignatureRef.current = graphStructureSignature(payload);
      savedCanvasNotesSignatureRef.current = canvasNotesSignature(payload.canvas_notes);
      setDirty(false);
      setStructureDirty(false);
      setNotesDirty(false);
      structureTouchedRef.current = false;
      setAutoSaveStatus("saved");
      setAutoSaveError(null);
      qc.invalidateQueries({ queryKey: ["workflow", workflow.id] });
      qc.invalidateQueries({ queryKey: ["workflow-preflight", workflow.id] });
      qc.invalidateQueries({ queryKey: ["etl-runtime-states", workflow.id] });
      qc.invalidateQueries({ queryKey: ["workflows"] });
      toast.success(t("flow.saveSuccess"), `${nodes.length} ${t("flow.nodesCount")} · ${edges.length} ${t("flow.edgesCount")}`);
    },
    onError: (e: any) =>
      toast.error(
        t("flow.saveErrorTitle"),
        friendlyErrorMessage(e, "No se pudo guardar el grafo."),
      ),
  });

  const persistGraphForNodeOperation = useCallback(
    async (nodeKey: string, stateOverride?: NodeFormState) => {
      if (isDraft) throw new Error(tr("Espera a que se guarde el flujo.", "Wait for the workflow to be saved."));
      revisionGuardRef.current.beforeSave();
      const baseNodes = nodesRef.current;
      const currentEdges = edgesRef.current;
      if (!baseNodes.some((node) => node.id === nodeKey)) {
        throw new Error(`El nodo '${nodeKey}' ya no existe en el canvas.`);
      }
      const editedNodes = stateOverride
        ? baseNodes.map((node) =>
            node.id === nodeKey ? applyNodeFormStateToFlowNode(node, stateOverride) : node,
          )
        : baseNodes;
      const currentNodes = hydrateMissingEtlDatasetInputs(editedNodes, currentEdges);
      const payload = flowToPayload(currentNodes, currentEdges, canvasNotesRef.current);
      const signature = graphSignature(payload);
      // Executing and resetting are runtime operations. Persist the graph only
      // when its exact payload changed; an unconditional PUT made every click
      // wait for graph versioning even when autosave had already committed it.
      if (!graphPayloadRequiresPersistence(payload, savedGraphSignatureRef.current)) return;
      let savedWorkflow: WorkflowDetail;
      try {
        savedWorkflow = await saveEditorGraph(payload);
      } catch (error) {
        if (stateOverride && isWorkflowEditConflict(error)) {
          nodesRef.current = currentNodes;
          setNodes(currentNodes);
          markStructureDirty();
        }
        throw error;
      }
      if (stateOverride || currentNodes !== baseNodes) {
        void qc.invalidateQueries({ queryKey: ["workflow-editor-bootstrap", workflow.id], refetchType: "none" });
        const patched = patchPersistedNodeIds(currentNodes, savedWorkflow);
        nodesRef.current = patched.nodes;
        setNodes(patched.nodes);
      } else {
        syncPersistedNodeIdsFromWorkflow(savedWorkflow);
      }
      savedGraphSignatureRef.current = signature;
      savedGraphStructureSignatureRef.current = graphStructureSignature(payload);
      savedCanvasNotesSignatureRef.current = canvasNotesSignature(payload.canvas_notes);
      setDirty(false);
      setStructureDirty(false);
      setNotesDirty(false);
      structureTouchedRef.current = false;
      setAutoSaveStatus("saved");
      setAutoSaveError(null);
    },
    [isDraft, markStructureDirty, qc, saveEditorGraph, syncPersistedNodeIdsFromWorkflow, tr, workflow.id],
  );

  type NodeRunRequest =
    | string
    | {
        nodeKey: string;
        superNodeKey?: string;
        keepEditorOpen?: boolean;
        stateOverride?: NodeFormState;
        runtimeStateOverride?: NodeFormState;
        forceRerunTarget?: boolean;
      };
  const seedOptimisticFlowExecution = useCallback(
    (
      execution: Execution,
      nodeKeys: string[],
      options: { preserveResolvedNodes?: boolean; graphNodes?: Node[] } = {},
    ) => {
      const keySet = new Set(nodeKeys);
      const preserveResolvedNodes = options.preserveResolvedNodes ?? true;
      const optimisticNodes = (options.graphNodes ?? nodesRef.current)
        .filter(
          (node) =>
            keySet.has(node.id) &&
            (!preserveResolvedNodes ||
              !shouldPreserveResolvedNodeDuringManualLaunch(node, etlRuntimeStateByNode.get(node.id))),
        )
        .map((node, index) => createOptimisticQueuedNodeExecution(execution.id, node, index));
      const optimisticDetail: ExecutionDetail = {
        ...createStreamedExecutionDetail(execution.id, workflow.id, execution),
        ...execution,
        node_executions: optimisticNodes,
      };
      const previousDetail = activeFlowExecutionDetailRef.current;
      if (previousDetail && previousDetail.id !== execution.id) {
        setHandoffFlowExecutionDetails((current) => {
          const next = { ...current, [previousDetail.id]: previousDetail };
          const retainedIds = Object.keys(next)
            .map(Number)
            .sort((left, right) => right - left)
            .slice(0, 20);
          return Object.fromEntries(retainedIds.map((executionId) => [executionId, next[executionId]]));
        });
      }
      setLocalFlowExecutionIds((current) => new Set(current).add(execution.id));
      setStreamedFlowExecutionDetail((current) =>
        current && current.id > optimisticDetail.id ? current : optimisticDetail,
      );
    },
    [etlRuntimeStateByNode, workflow.id],
  );
  const runUntilNode = useMutation({
    mutationFn: async (request: NodeRunRequest) => {
      const nodeKey = typeof request === "string" ? request : request.nodeKey;
      const stateOverride = typeof request === "string" ? undefined : request.stateOverride;
      const runtimeStateOverride = typeof request === "string" ? undefined : request.runtimeStateOverride;
      const forceRerunTarget = typeof request === "string" ? false : Boolean(request.forceRerunTarget);
      const superNodeKey = typeof request === "string" ? undefined : request.superNodeKey;
      if (superNodeKey) {
        const internalNodes = superNodeNodesRef.current;
        if (!internalNodes.some((node) => node.id === nodeKey)) {
          throw new Error(tr("El nodo interno ya no existe.", "The internal node no longer exists."));
        }
        const internalEdges = superNodeEdgesRef.current;
        const editedNodes = stateOverride
          ? internalNodes.map((node) => node.id === nodeKey ? applyNodeFormStateToFlowNode(node, stateOverride) : node)
          : internalNodes;
        const preparedNodes = hydrateMissingEtlDatasetInputs(editedNodes, internalEdges);
        if (preparedNodes !== internalNodes) setSuperNodeGraph(preparedNodes, internalEdges);
        await persistGraphForNodeOperation(superNodeKey);
        return WorkflowsApi.run(workflow.id, {
          super_node_key: superNodeKey,
          internal_target_node_key: nodeKey,
          run_config: runtimeStateOverride ? {
            dagflow_node_config_overrides: { [nodeKey]: { config: runtimeStateOverride.config } },
          } : undefined,
        });
      }
      const validationOverride = runtimeStateOverride ?? stateOverride;
      const scope = branchAwareRunUntilNodeKeys(nodeKey, nodesRef.current, edgesRef.current);
      if (!scope.includes(nodeKey)) scope.push(nodeKey);
      const editedValidationNodes = validationOverride
        ? nodesRef.current.map((node) =>
            node.id === nodeKey ? applyNodeFormStateToFlowNode(node, validationOverride) : node,
          )
        : nodesRef.current;
      const validationNodes = hydrateMissingEtlDatasetInputs(editedValidationNodes, edgesRef.current);
      const validationIssues = validationOverride || validationNodes !== nodesRef.current
        ? validateFlowGraph({ workflowId: workflow.id, nodes: validationNodes, edges: edgesRef.current })
        : graphErrors;
      const scopedIssues = graphErrorsForScope(validationIssues, scope);
      if (scopedIssues.length > 0) {
        throw new Error(
          graphIssueActionMessage(
            scopedIssues,
            validationNodes,
            "No se puede ejecutar todavia.",
          ),
        );
      }
      await persistGraphForNodeOperation(nodeKey, stateOverride);
      const runConfig: Record<string, unknown> = {
        dagflow_scope: "run_until_node",
        target_node_key: nodeKey,
        dagflow_freeze_successful_upstream: true,
      };
      if (runtimeStateOverride || forceRerunTarget) {
        runConfig.dagflow_skip_successful_target = false;
      }
      if (runtimeStateOverride) {
        runConfig.dagflow_node_config_overrides = {
          [nodeKey]: {
            config: runtimeStateOverride.config,
          },
        };
      }
      return WorkflowsApi.run(workflow.id, {
        node_keys: scope,
        run_config: runConfig,
      });
    },
    onMutate: (request) => {
      const nodeKey = typeof request === "string" ? request : request.nodeKey;
      const internal = typeof request !== "string" && Boolean(request.superNodeKey);
      const launchNodes = internal ? superNodeNodesRef.current : nodesRef.current;
      const launchEdges = internal ? superNodeEdgesRef.current : edgesRef.current;
      const scope = internal ? upstreamNodeKeys(nodeKey, launchEdges) : branchAwareRunUntilNodeKeys(nodeKey, launchNodes, launchEdges);
      const forceRerunTarget = internal || (
        typeof request !== "string" &&
        (Boolean(request.forceRerunTarget) || Boolean(request.runtimeStateOverride)));
      const preparingKeys = manualLaunchPreparingNodeKeys({
        edges: launchEdges,
        etlRuntimeStateByNode,
        flowExecutionNodeByKey,
        forceNodeKeys: forceRerunTarget ? [nodeKey] : [],
        nodeKeys: scope,
        nodes: launchNodes,
      });
      setLocalRunLaunchNodeKeys((current) => new Set([...current, ...scope]));
      setLocalRunPreparingNodeKeys(
        (current) => new Set([...current, ...preparingKeys]),
      );
      localRunLaunchRequestCountRef.current += 1;
      setLocalRunLaunchPending(true);
      return {
        scope,
        preparingKeys: [...preparingKeys],
        preserveResolvedNodes: !forceRerunTarget,
        graphNodes: internal ? launchNodes : undefined,
      };
    },
    onSuccess: (execution, request, context) => {
      const keepEditorOpen = typeof request !== "string" && Boolean(request.keepEditorOpen);
      const nodeKey = typeof request === "string" ? request : request.nodeKey;
      const { id, created_at, started_at } = execution;
      setLastCanvasLaunch({ run: { id, created_at, started_at }, nodeKey, path: [] });
      setDirty(false);
      if (!keepEditorOpen) setEditingNodeId(null);
      setLocalFlowExecutionId((current) => newestExecutionId(current, execution.id));
      seedOptimisticFlowExecution(
        execution,
        context?.preparingKeys ?? [nodeKey],
        { preserveResolvedNodes: context?.preserveResolvedNodes ?? true, graphNodes: context?.graphNodes },
      );
      const completedPreparation = new Set(context?.preparingKeys ?? [nodeKey]);
      setLocalRunPreparingNodeKeys(
        (current) => new Set([...current].filter((key) => !completedPreparation.has(key))),
      );
      qc.invalidateQueries({ queryKey: ["workflow", workflow.id] });
      qc.invalidateQueries({ queryKey: ["workflow-preflight", workflow.id] });
      qc.invalidateQueries({ queryKey: ["workflow-executions", workflow.id] });
      qc.invalidateQueries({ queryKey: ["etl-runtime-states", workflow.id] });
      qc.invalidateQueries({ queryKey: ["recent-executions"] });
      qc.invalidateQueries({ queryKey: ["dashboard-bootstrap"] });
      toast.success(tr("Ejecución iniciada", "Execution started"), tr(`#${execution.id} · nodos anteriores exitosos quedan congelados`, `#${execution.id} · previously successful nodes remain frozen`));
    },
    onError: (e: any, _request, context) => {
      const failedScope = new Set(context?.scope ?? []);
      setLocalRunLaunchNodeKeys(
        (current) => new Set([...current].filter((nodeKey) => !failedScope.has(nodeKey))),
      );
      const failedPreparation = new Set(context?.preparingKeys ?? []);
      setLocalRunPreparingNodeKeys(
        (current) => new Set([...current].filter((nodeKey) => !failedPreparation.has(nodeKey))),
      );
      toast.error(
        tr("No se pudo ejecutar el nodo", "Failed to run node"),
        friendlyErrorMessage(e, "Revisa configuración y conexiones anteriores."),
      );
    },
    onSettled: () => {
      localRunLaunchRequestCountRef.current = Math.max(
        0,
        localRunLaunchRequestCountRef.current - 1,
      );
      setLocalRunLaunchPending(localRunLaunchRequestCountRef.current > 0);
    },
  });
  runNodeActionRef.current = (nodeId: string) => {
    if (editorReadOnly || launchTargetsArePending([nodeId, ...(activeSuperNodeId ? [activeSuperNodeId] : [])], localRunLaunchNodeKeys)) return;
    runUntilNode.mutate(activeSuperNodeId ? { nodeKey: nodeId, superNodeKey: activeSuperNodeId } : nodeId);
  };

  const runSelectedNodes = useMutation({
    mutationFn: async (nodeKeys: string[]) => {
      const uniqueNodeKeys = [...new Set(nodeKeys)]
        .map((nodeKey) => String(nodeKey).trim())
        .filter((nodeKey) => nodeKey && nodesRef.current.some((node) => node.id === nodeKey));
      if (uniqueNodeKeys.length === 0) {
        throw new Error("Selecciona al menos un nodo para ejecutar.");
      }
      const scopedIssues = graphErrorsForScope(graphErrors, uniqueNodeKeys);
      if (scopedIssues.length > 0) {
        throw new Error(
          graphIssueActionMessage(
            scopedIssues,
            nodesRef.current,
            "No se puede ejecutar la seleccion todavia.",
          ),
        );
      }
      await persistGraphForNodeOperation(uniqueNodeKeys[0]);
      return WorkflowsApi.run(workflow.id, {
        node_keys: uniqueNodeKeys,
        run_config: {
          dagflow_scope: "run_selected_nodes",
          target_node_keys: uniqueNodeKeys,
          dagflow_freeze_successful_upstream: true,
          dagflow_skip_successful_selected: false,
        },
      });
    },
    onMutate: (nodeKeys) => {
      const uniqueNodeKeys = [...new Set(nodeKeys)]
        .map((nodeKey) => String(nodeKey).trim())
        .filter((nodeKey) => nodeKey && nodesRef.current.some((node) => node.id === nodeKey));
      const preparingKeys = manualLaunchPreparingNodeKeys({
        edges: edgesRef.current,
        etlRuntimeStateByNode,
        nodeKeys: uniqueNodeKeys,
        nodes: nodesRef.current,
        preserveResolvedNodes: false,
      });
      setLocalRunLaunchNodeKeys((current) => new Set([...current, ...uniqueNodeKeys]));
      setLocalRunPreparingNodeKeys(
        (current) => new Set([...current, ...preparingKeys]),
      );
      localRunLaunchRequestCountRef.current += 1;
      setLocalRunLaunchPending(true);
      return { nodeKeys: uniqueNodeKeys, preparingKeys: [...preparingKeys] };
    },
    onSuccess: (execution, nodeKeys, context) => {
      setDirty(false);
      setLocalFlowExecutionId((current) => newestExecutionId(current, execution.id));
      seedOptimisticFlowExecution(
        execution,
        context?.preparingKeys ?? nodeKeys,
        { preserveResolvedNodes: false },
      );
      const completedPreparation = new Set(context?.preparingKeys ?? nodeKeys);
      setLocalRunPreparingNodeKeys(
        (current) => new Set([...current].filter((key) => !completedPreparation.has(key))),
      );
      qc.invalidateQueries({ queryKey: ["workflow", workflow.id] });
      qc.invalidateQueries({ queryKey: ["workflow-preflight", workflow.id] });
      qc.invalidateQueries({ queryKey: ["workflow-executions", workflow.id] });
      qc.invalidateQueries({ queryKey: ["etl-runtime-states", workflow.id] });
      qc.invalidateQueries({ queryKey: ["recent-executions"] });
      qc.invalidateQueries({ queryKey: ["dashboard-bootstrap"] });
      toast.success(
        tr("Ejecución iniciada", "Execution started"),
        tr(`#${execution.id} · ${nodeKeys.length} nodo(s) seleccionados`, `#${execution.id} · ${nodeKeys.length} selected node(s)`),
      );
    },
    onError: (e: any, _nodeKeys, context) => {
      const failedNodeKeys = new Set(context?.nodeKeys ?? []);
      setLocalRunLaunchNodeKeys(
        (current) => new Set([...current].filter((nodeKey) => !failedNodeKeys.has(nodeKey))),
      );
      const failedPreparation = new Set(context?.preparingKeys ?? []);
      setLocalRunPreparingNodeKeys(
        (current) => new Set([...current].filter((nodeKey) => !failedPreparation.has(nodeKey))),
      );
      toast.error(
        tr("No se pudo ejecutar la selección", "Selection could not be executed"),
        friendlyErrorMessage(e, "Revisa la configuración de los nodos seleccionados."),
      );
    },
    onSettled: () => {
      localRunLaunchRequestCountRef.current = Math.max(
        0,
        localRunLaunchRequestCountRef.current - 1,
      );
      setLocalRunLaunchPending(localRunLaunchRequestCountRef.current > 0);
    },
  });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.ctrlKey || event.key !== "Enter" || event.altKey || event.metaKey || event.shiftKey) return;
      if (isTypingTarget(event.target)) return;
      if (editorReadOnly || showExecutionCanvas) return;
      if (activeSuperNodeId) {
        event.preventDefault();
        if (selectedNodeIds.length === 1) {
          runNodeActionRef.current(selectedNodeIds[0]);
          return;
        }
        if (launchTargetsArePending([activeSuperNodeId], localRunLaunchNodeKeys)) return;
        if (activeSuperNodeRunUntilErrors.length > 0) {
          toast.error(tr("No se pudo ejecutar hasta este super nodo", "Could not run up to this super node"), t("flow.fixBeforeRun"));
          return;
        }
        runUntilNode.mutate(activeSuperNodeId);
        return;
      }
      if (selectedRunnableNodeIds.length > 1) {
        event.preventDefault();
        if (launchTargetsArePending(selectedRunnableNodeIds, localRunLaunchNodeKeys)) return;
        runSelectedNodes.mutate(selectedRunnableNodeIds);
        return;
      }
      if (!selectedRunnableNodeId) return;
      event.preventDefault();
      if (launchTargetsArePending([selectedRunnableNodeId], localRunLaunchNodeKeys)) return;
      if (selectedRunUntilErrors.length > 0) {
        toast.error(tr("No se pudo ejecutar hasta este nodo", "Could not run to this node"), t("flow.fixBeforeRun"));
        return;
      }
      runUntilNode.mutate(selectedRunnableNodeId);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    activeSuperNodeId,
    activeSuperNodeRunUntilErrors.length,
    editorReadOnly,
    localRunLaunchNodeKeys,
    runUntilNode,
    runSelectedNodes,
    selectedNodeIds,
    selectedRunnableNodeIds,
    selectedRunnableNodeId,
    selectedRunErrors.length,
    selectedRunUntilErrors.length,
    showExecutionCanvas,
    t,
    toast,
  ]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      const modifier = event.ctrlKey || event.metaKey;
      if (!modifier || event.altKey || (key !== "z" && key !== "y")) return;
      if (isTypingTarget(event.target)) return;
      if (editorReadOnly || showExecutionCanvas) return;
      if (activeSuperNodeId) return;
      event.preventDefault();
      if (key === "y" || (key === "z" && event.shiftKey)) {
        redoCanvas();
        return;
      }
      undoCanvas();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeSuperNodeId, editorReadOnly, redoCanvas, showExecutionCanvas, undoCanvas]);

  const resetNodeRuntime = useMutation({
    mutationFn: async ({ nodeKey, includeDownstream, superNodeKey }: { nodeKey: string; includeDownstream: boolean; superNodeKey?: string }) => {
      await persistGraphForNodeOperation(superNodeKey ?? nodeKey);
      const pendingApprovalExecutionIds = concurrentRenderableFlowExecutionDetails
        .filter((detail) => LIVE_EXECUTION_STATUSES.has(detail.status) &&
          detail.approval_requests?.some((request) => request.node_key === nodeKey && request.status === "pending"))
        .map((detail) => detail.id);
      if (pendingApprovalExecutionIds.length > 0) {
        // A paused approval owns an active execution. Resetting its cache alone
        // is deferred by the server and leaves the old decision visible.
        await Promise.all(pendingApprovalExecutionIds.map((executionId) => ExecutionsApi.cancel(executionId)));
      }
      const result = await WorkflowsApi.resetNodeRuntime(workflow.id, nodeKey, {
        include_downstream: includeDownstream,
        delete_cache: true,
        super_node_key: superNodeKey,
      });
      return { result, pendingApprovalExecutionIds };
    },
    onMutate: ({ nodeKey, includeDownstream, superNodeKey }) => {
      const optimisticKeys = includeDownstream
        ? downstreamNodeKeys(nodeKey, superNodeKey ? superNodeEdgesRef.current : edgesRef.current, true)
        : [nodeKey];
      setLocalRuntimeResetNodeKeys((current) => new Set([...current, ...optimisticKeys]));
      return { optimisticKeys };
    },
    onSuccess: ({ result, pendingApprovalExecutionIds }) => {
      const resetNodeKeys = [...new Set(result.nodes_reset)];
      const resetFloor = normalizeResetExecutionFloor(result.reset_execution_floor);
      if (resetNodeKeys.length > 0) {
        applyRuntimeResetToCanvas(resetNodeKeys, resetFloor);
        const resetKeySet = new Set(resetNodeKeys);
        setLocalRunLaunchNodeKeys((current) => new Set([...current].filter((nodeKey) => !resetKeySet.has(nodeKey))));
        resetEtlPreviewState();
      }
      setNodeMenu(null);
      qc.invalidateQueries({ queryKey: ["flow-execution-detail"] });
      qc.invalidateQueries({ queryKey: ["workflow", workflow.id] });
      qc.invalidateQueries({ queryKey: ["workflow-preflight", workflow.id] });
      qc.invalidateQueries({ queryKey: ["workflow-executions", workflow.id] });
      qc.invalidateQueries({ queryKey: ["etl-runtime-states", workflow.id] });
      qc.invalidateQueries({ queryKey: ["etl-source-schemas", workflow.id] });
      qc.invalidateQueries({ queryKey: ["recent-executions"] });
      qc.invalidateQueries({ queryKey: ["dashboard-bootstrap"] });
      const deferredCount = result.nodes_deferred_active?.length ?? 0;
      toast.success(
        tr("Ejecución reiniciada", "Restarted execution"),
        tr(
          `${result.nodes_reset.length} nodo(s), ${result.cache_files_deleted} cache(s)${pendingApprovalExecutionIds.length ? ` · ${pendingApprovalExecutionIds.length} corrida(s) de aprobación cancelada(s)` : ""}${deferredCount > 0 ? ` · ${deferredCount} activo(s) diferidos` : ""}`,
          `${result.nodes_reset.length} node(s), ${result.cache_files_deleted} cache(s)${pendingApprovalExecutionIds.length ? ` · ${pendingApprovalExecutionIds.length} approval run(s) cancelled` : ""}${deferredCount > 0 ? ` · ${deferredCount} active deferred` : ""}`,
        ),
      );
    },
    onError: (e: any) =>
      toast.error(
        tr("No se pudo reiniciar la ejecución", "Failed to restart execution"),
        friendlyErrorMessage(e, "No se borró configuración."),
      ),
    onSettled: (_data, _error, _variables, context) => {
      const settledKeys = new Set(context?.optimisticKeys ?? []);
      setLocalRuntimeResetNodeKeys(
        (current) => new Set([...current].filter((nodeKey) => !settledKeys.has(nodeKey))),
      );
    },
  });
  resetNodeActionRef.current = (nodeId: string) => {
    if (editorReadOnly || resetNodeRuntime.isPending) return;
    resetNodeRuntime.mutate({ nodeKey: nodeId, includeDownstream: true, superNodeKey: activeSuperNodeId ?? undefined });
  };

  const resetSelectedNodesRuntime = useMutation({
    mutationFn: async (nodeKeys: string[]) => {
      const uniqueNodeKeys = [...new Set(nodeKeys)]
        .map((nodeKey) => String(nodeKey).trim())
        .filter((nodeKey) => nodeKey && nodesRef.current.some((node) => node.id === nodeKey));
      if (uniqueNodeKeys.length === 0) {
        throw new Error("Selecciona al menos un nodo para reiniciar.");
      }
      await persistGraphForNodeOperation(uniqueNodeKeys[0]);
      const result = await WorkflowsApi.resetNodesRuntime(workflow.id, {
        node_keys: uniqueNodeKeys,
        include_downstream: true,
        delete_cache: true,
      });
      return { result };
    },
    onMutate: (nodeKeys) => {
      const optimisticKeys = new Set<string>();
      nodeKeys.forEach((nodeKey) => {
        downstreamNodeKeys(nodeKey, edgesRef.current, true).forEach((key) => optimisticKeys.add(key));
      });
      setLocalRuntimeResetNodeKeys((current) => new Set([...current, ...optimisticKeys]));
      return { optimisticKeys: [...optimisticKeys] };
    },
    onSuccess: ({ result }) => {
      const resetNodeKeys = [...new Set(result.nodes_reset)];
      const resetFloor = normalizeResetExecutionFloor(result.reset_execution_floor);
      if (resetNodeKeys.length > 0) {
        applyRuntimeResetToCanvas(resetNodeKeys, resetFloor);
        const resetKeySet = new Set(resetNodeKeys);
        setLocalRunLaunchNodeKeys((current) => new Set([...current].filter((nodeKey) => !resetKeySet.has(nodeKey))));
        resetEtlPreviewState();
      }
      setNodeMenu(null);
      qc.invalidateQueries({ queryKey: ["flow-execution-detail"] });
      qc.invalidateQueries({ queryKey: ["workflow", workflow.id] });
      qc.invalidateQueries({ queryKey: ["workflow-preflight", workflow.id] });
      qc.invalidateQueries({ queryKey: ["workflow-executions", workflow.id] });
      qc.invalidateQueries({ queryKey: ["etl-runtime-states", workflow.id] });
      qc.invalidateQueries({ queryKey: ["etl-source-schemas", workflow.id] });
      qc.invalidateQueries({ queryKey: ["recent-executions"] });
      qc.invalidateQueries({ queryKey: ["dashboard-bootstrap"] });
      const deferredCount = result.nodes_deferred_active?.length ?? 0;
      toast.success(
        tr("Selección reiniciada", "Selection reset"),
        tr(
          `${result.nodes_reset.length} nodo(s), ${result.cache_files_deleted} cache(s)${deferredCount > 0 ? ` · ${deferredCount} activo(s) diferidos` : ""}`,
          `${result.nodes_reset.length} node(s), ${result.cache_files_deleted} cache(s)${deferredCount > 0 ? ` · ${deferredCount} active deferred` : ""}`,
        ),
      );
    },
    onError: (e: any) =>
      toast.error(
        tr("No se pudo reiniciar la selección", "Could not reset selection"),
        friendlyErrorMessage(e, "No se borró configuración."),
      ),
    onSettled: (_data, _error, _variables, context) => {
      const settledKeys = new Set(context?.optimisticKeys ?? []);
      setLocalRuntimeResetNodeKeys(
        (current) => new Set([...current].filter((nodeKey) => !settledKeys.has(nodeKey))),
      );
    },
  });

  const cancelFlowExecutions = useMutation({
    mutationFn: async (executionIds: number[]) => {
      const uniqueIds = [...new Set(executionIds)]
        .map((executionId) => Number(executionId))
        .filter((executionId) => Number.isFinite(executionId) && executionId > 0);
      if (uniqueIds.length === 0) {
        throw new Error("No hay una ejecución activa para detener.");
      }
      const settled = await Promise.allSettled(
        uniqueIds.map((executionId) => ExecutionsApi.cancel(executionId)),
      );
      const results = settled.map((result, index) => ({
        executionId: uniqueIds[index],
        result,
      }));
      if (results.every((item) => item.result.status === "rejected")) {
        const firstRejected = results.find(
          (item): item is { executionId: number; result: PromiseRejectedResult } =>
            item.result.status === "rejected",
        );
        throw firstRejected?.result.reason ?? new Error("No se pudo detener la ejecución.");
      }
      return results;
    },
    onSuccess: (results) => {
      const cancelledExecutionIds = new Set(
        results
          .filter((item) => item.result.status === "fulfilled")
          .map((item) => item.executionId),
      );
      setLocalFlowExecutionId((current) => (current && cancelledExecutionIds.has(current) ? null : current));
      setLocalFlowExecutionIds(
        (current) => new Set([...current].filter((executionId) => !cancelledExecutionIds.has(executionId))),
      );
      setHandoffFlowExecutionDetails((current) =>
        Object.fromEntries(
          Object.entries(current).filter(
            ([executionId]) => !cancelledExecutionIds.has(Number(executionId)),
          ),
        ),
      );
      setStreamedFlowExecutionDetail((current) =>
        current && cancelledExecutionIds.has(current.id) ? null : current,
      );
      qc.invalidateQueries({ queryKey: ["flow-execution-detail"] });
      qc.invalidateQueries({ queryKey: ["workflow-executions", workflow.id] });
      qc.invalidateQueries({ queryKey: ["workflow-executions", workflow.id] });
      qc.invalidateQueries({ queryKey: ["etl-runtime-states", workflow.id] });
      qc.invalidateQueries({ queryKey: ["recent-executions"] });
      qc.invalidateQueries({ queryKey: ["dashboard-bootstrap"] });
      const failedCount = results.length - cancelledExecutionIds.size;
      const label =
        cancelledExecutionIds.size === 1
          ? `#${[...cancelledExecutionIds][0]}`
          : `${cancelledExecutionIds.size} ejecuciones`;
      toast.success(
        cancelledExecutionIds.size === 1 ? "Ejecución detenida" : "Ejecuciones detenidas",
        failedCount > 0 ? `${label} · ${failedCount} ya habían terminado` : label,
      );
    },
    onError: (e: any) =>
      toast.error(
        tr("No se pudo detener la ejecución", "Could not stop execution"),
        friendlyErrorMessage(e, "La ejecución ya pudo haber terminado."),
      ),
  });

  const requestSave = useCallback(() => {
    if (isDraft) {
      void autoSaveCurrentGraph();
      return;
    }
    if (configurationIssues.length > 0) {
      setShowIncompleteSaveWarning(true);
      return;
    }
    save.mutate();
  }, [autoSaveCurrentGraph, configurationIssues.length, isDraft, save]);

  const editingNode = useMemo(
    () => canvasNodesRaw.find((n) => n.id === editingNodeId) ?? null,
    [canvasNodesRaw, editingNodeId],
  );
  const editingNodeEtlInputOptions = useMemo<EtlDatasetOption[]>(() => {
    if (!editingNodeId) return [];
    const upstreamIds = canvasEdgesRaw
      .filter((edge) => edge.target === editingNodeId)
      .map((edge) => edge.source);
    const directNexo = (editingNode?.data as SfNodeData | undefined)?.type === "nexo";
    if (directNexo && new Set(upstreamIds).size !== 2) return [];
    const seen = new Set<string>();
    return upstreamIds
      .flatMap((nodeId) => resolveEtlDatasetSources(canvasNodesRaw, canvasEdgesRaw, nodeId)
        .filter((source) => !directNexo || source.nodeId === nodeId))
      .map<EtlDatasetOption | null>((resolved) => {
        if (seen.has(resolved.nodeId)) return null;
        seen.add(resolved.nodeId);
        return {
          nodeId: resolved.nodeId,
          label: resolved.label,
          type: resolved.type,
          config: resolved.config,
          schema: etlSchemaByNodeId.get(resolved.nodeId),
        };
      })
      .filter((item): item is EtlDatasetOption => Boolean(item));
  }, [canvasEdgesRaw, canvasNodesRaw, editingNode, editingNodeId, etlSchemaByNodeId]);
  const editingNodeEmailAttachmentOptions = useMemo<EtlAttachmentOption[]>(() => {
    if (!editingNodeId || (editingNode?.data as SfNodeData | undefined)?.type !== "send_email") return [];
    return upstreamPipelineNodeKeys(editingNodeId, canvasEdgesRaw)
      .map<EtlAttachmentOption | null>((nodeId) => {
        const node = canvasNodesRaw.find((item) => item.id === nodeId);
        const data = node?.data as SfNodeData | undefined;
        if (!node || !data) return null;
        const runtime = etlRuntimeStateByNode.get(nodeId);
        if (!nodeMayProduceEmailAttachment(data, runtime)) return null;
        const detected = emailAttachmentRuntimePath(runtime);
        return {
          nodeId,
          label: data.label || nodeId,
          type: data.type,
          config: data.config ?? {},
          reportExecutionId: runtime?.history?.find((run) => run.html_path || run.status === "success")?.execution_id
            ?? runtime?.execution_id,
          detectedPath: detected.path,
          detectedBytes: detected.bytes,
          reportBytes: detected.reportBytes,
          detectedKind: detected.kind,
        };
      })
      .filter((item): item is EtlAttachmentOption => Boolean(item));
  }, [canvasEdgesRaw, canvasNodesRaw, editingNode, editingNodeId, etlRuntimeStateByNode]);
  const editingNodeSensorControlTargetOptions = useMemo<SensorControlTargetOption[]>(() => {
    if (!editingNodeId || (editingNode?.data as SfNodeData | undefined)?.type !== "sensor_control") return [];
    return upstreamPipelineNodeKeys(editingNodeId, canvasEdgesRaw)
      .map<SensorControlTargetOption | null>((nodeId) => {
        const node = canvasNodesRaw.find((item) => item.id === nodeId);
        const data = node?.data as SfNodeData | undefined;
        if (!node || !data || data.type !== "sensor") return null;
        const config = data.config ?? {};
        return {
          nodeId,
          label: data.label || nodeId,
          enabled: config.enabled !== false,
          config,
        };
      })
      .filter((item): item is SensorControlTargetOption => Boolean(item));
  }, [canvasEdgesRaw, canvasNodesRaw, editingNode, editingNodeId]);
  const editingNodeSensorOutputParameters = useMemo<SensorOutputParameterOption[]>(() => {
    if (!editingNodeId) return [];
    const outputsByNode = new Map<string, WorkflowSensorOutput>(
      (workflowSensorOutputs.data ?? []).map((output) => [output.node_key, output]),
    );
    return sensorOutputParametersForTarget(editingNodeId, canvasNodesRaw, canvasEdgesRaw)
      .map((parameter) => {
        const output = outputsByNode.get(parameter.nodeId);
        if (!output) return parameter;
        return {
          ...parameter,
          value: parameter.route === "true" ? output.true_dates : output.false_dates,
          executionId: output.execution_id,
          updatedAt: output.updated_at,
        };
      });
  }, [canvasEdgesRaw, canvasNodesRaw, editingNodeId, workflowSensorOutputs.data]);
  const subWorkflowPreviewNode = useMemo(
    () => nodes.find((n) => n.id === subWorkflowPreviewNodeId) ?? null,
    [nodes, subWorkflowPreviewNodeId],
  );
  const nodeMenuNode = useMemo(
    () => canvasNodesRaw.find((node) => node.id === nodeMenu?.nodeId) ?? null,
    [canvasNodesRaw, nodeMenu],
  );
  const nodeMenuData = nodeMenuNode?.data as SfNodeData | undefined;
  const nodeMenuType = nodeMenuData?.type;
  const nodeMenuPreviewKind = nodePreviewKind(nodeMenuType);
  const nodeMenuHasTerminalPreview = nodeHasTerminalPreview(nodeMenuType);
  const qualityQueriesExecutionId = qualityQueriesNodeId
    ? flowExecutionNodeByKey.get(qualityQueriesNodeId)?.execution_id ?? null
    : null;
  const loopEndPreviewExecutionId = loopEndPreviewNodeId
    ? flowExecutionNodeByKey.get(loopEndPreviewNodeId)?.execution_id ?? null
    : null;
  const loopEndPreviewLabel = loopEndPreviewNodeId
    ? (canvasNodesRaw.find((node) => node.id === loopEndPreviewNodeId)?.data as SfNodeData | undefined)?.label ?? "Loop End"
    : "Loop End";
  const nodeMenuRunUntilErrors = useMemo(() => {
    if (!nodeMenu?.nodeId || isEditingSuperNode) return [];
    const scope = branchAwareRunUntilNodeKeys(nodeMenu.nodeId, nodes, edges);
    if (!scope.includes(nodeMenu.nodeId)) scope.push(nodeMenu.nodeId);
    return graphErrorsForScope(graphErrors, scope);
  }, [edges, graphErrors, isEditingSuperNode, nodeMenu, nodes]);
  const initialNodeForm: NodeFormState | null = editingNode
    ? {
        name: (editingNode.data as SfNodeData).label,
        description: ((editingNode.data as SfNodeData).description as string) ?? "",
        config: normalizeNodeConfigForEdit(
          (editingNode.data as SfNodeData).type,
          (editingNode.data as SfNodeData).config ?? {},
        ),
        max_retries: (editingNode.data as SfNodeData).max_retries ?? 0,
        retry_delay_seconds: (editingNode.data as SfNodeData).retry_delay_seconds ?? 0,
        retry_backoff_multiplier: (editingNode.data as SfNodeData).retry_backoff_multiplier ?? 1,
        retry_max_delay_seconds: (editingNode.data as SfNodeData).retry_max_delay_seconds ?? 0,
        retry_jitter_seconds: (editingNode.data as SfNodeData).retry_jitter_seconds ?? 0,
        pool_id: (editingNode.data as SfNodeData).pool_id ?? null,
        pool_slots: (editingNode.data as SfNodeData).pool_slots ?? 1,
        queue_id: (editingNode.data as SfNodeData).queue_id ?? null,
        timeout_seconds: (editingNode.data as SfNodeData).timeout_seconds ?? 0,
        sla_seconds: (editingNode.data as SfNodeData).sla_seconds ?? 0,
        deadline_seconds: (editingNode.data as SfNodeData).deadline_seconds ?? 0,
      }
    : null;

  const activeSuperNodeLabel = (activeSuperNode?.data as SfNodeData | undefined)?.label ?? "Super nodo";
  const canvasTitle = isEditingSuperNode
    ? `Super nodo · ${activeSuperNodeLabel}`
    : compactChrome
      ? t("flow.visualEditor")
      : workflow.name;
  const canvasSubtitle = isEditingSuperNode
    ? "Flujo interno editable"
    : compactChrome
      ? workflow.name
      : t("flow.visualEditor");
  const trackedExecution = activeFlowExecutionDetail
    ? concurrentRenderableFlowExecutionDetails.find(
        (execution) => execution.id === activeFlowExecutionDetail.id,
      )
    : undefined;
  const activeExecutionIdsForNodeKeys = useCallback(
    (nodeKeys: string[]) => {
      const targetNodeKeys = new Set(
        nodeKeys.map((nodeKey) => String(nodeKey).trim()).filter(Boolean),
      );
      if (targetNodeKeys.size === 0) return [];
      const nodeIds = nodes.map((node) => node.id);
      const executionIds = new Set<number>();
      concurrentRenderableFlowExecutionDetails.forEach((detail) => {
        if (isTerminalExecutionStatus(detail.status)) return;
        const scopedNodeKeys = new Set(scopedActiveRunNodeKeys(detail.run_config, nodeIds, edges));
        const materializedNodeKeys = new Set(
          (detail.node_executions ?? []).map((nodeExecution) => nodeExecution.node_key),
        );
        for (const nodeKey of targetNodeKeys) {
          if (scopedNodeKeys.has(nodeKey) || materializedNodeKeys.has(nodeKey) || detail.run_config?._dagflow_super_node_key === nodeKey) {
            executionIds.add(detail.id);
            break;
          }
        }
      });
      return [...executionIds].sort((left, right) => left - right);
    },
    [concurrentRenderableFlowExecutionDetails, edges, nodes],
  );
  const activeSuperNodeCancellableExecutionIds = useMemo(
    () => (activeSuperNodeId ? activeExecutionIdsForNodeKeys([activeSuperNodeId]) : []),
    [activeExecutionIdsForNodeKeys, activeSuperNodeId],
  );
  const selectedCancellableExecutionIds = useMemo(
    () => activeExecutionIdsForNodeKeys(selectedRunnableNodeIds),
    [activeExecutionIdsForNodeKeys, selectedRunnableNodeIds],
  );
  const stopExecutionTitle = useCallback((executionIds: number[]) => {
    if (executionIds.length === 0) return "No hay una ejecución activa para detener";
    if (executionIds.length === 1) return `Detener ejecución #${executionIds[0]}`;
    return `Detener ${executionIds.length} ejecuciones activas de esta selección`;
  }, []);
  const hasSelectedRunnableNodes = selectedRunnableNodeCount > 0;
  const selectedActionIsMulti = selectedRunnableNodeCount > 1;
  const selectedActionRunPending = launchTargetsArePending(
    selectedRunnableNodeIds,
    localRunLaunchNodeKeys,
  );
  const activeSuperNodeRunPending = Boolean(
    activeSuperNodeId && launchTargetsArePending([activeSuperNodeId], localRunLaunchNodeKeys),
  );
  const nodeMenuRunPending = Boolean(
    nodeMenu?.nodeId && launchTargetsArePending([nodeMenu.nodeId], localRunLaunchNodeKeys),
  );
  const selectedActionResetPending = resetNodeRuntime.isPending || resetSelectedNodesRuntime.isPending;
  const selectedActionHasValidationIssues = selectedActionIsMulti
    ? selectedRunErrors.length > 0
    : selectedRunUntilErrors.length > 0;
  const rootSensorSummary = useMemo(() => {
    const incomingTargets = new Set(canvasEdgesRaw.map((edge) => edge.target));
    const rootSensors = canvasNodesRaw.filter((node) => {
      const data = node.data as SfNodeData | undefined;
      if (data?.type !== "sensor") return false;
      const sensorType = String(data.config?.sensor_type ?? "query_lz_ingestion");
      return !incomingTargets.has(node.id) && ["query_lz_ingestion", "recurrence", TABLE_CONDITION].includes(sensorType);
    });
    return {
      total: rootSensors.length,
      active: rootSensors.filter((node) => (node.data as SfNodeData).config?.enabled !== false).length,
      paused: rootSensors.filter((node) => (node.data as SfNodeData).config?.enabled === false).length,
    };
  }, [canvasEdgesRaw, canvasNodesRaw]);
  const rootSensorStatus: WorkflowSensorSummary["status"] =
    rootSensorSummary.total === 0
      ? "none"
      : rootSensorSummary.active === rootSensorSummary.total
        ? "active"
        : rootSensorSummary.paused === rootSensorSummary.total
          ? "paused"
          : "mixed";
  const sensorToolbarBusy = sensorToggleLoadingKeys.has("__all__");
  const activeSchedules = useMemo(
    () => (workflowSchedules.data ?? []).filter((schedule: Schedule) => schedule.is_active),
    [workflowSchedules.data],
  );
  const nextActiveSchedule = useMemo(() => {
    return [...activeSchedules].sort((left, right) => {
      const leftTime = parseBogotaDate(left.next_run_at)?.getTime() ?? Number.MAX_SAFE_INTEGER;
      const rightTime = parseBogotaDate(right.next_run_at)?.getTime() ?? Number.MAX_SAFE_INTEGER;
      return leftTime - rightTime;
    })[0] ?? null;
  }, [activeSchedules]);
  const trackedExecutionStatus = trackedExecution?.status ?? null;
  const trackedExecutionIsActive = Boolean(
    trackedExecutionStatus && !isTerminalExecutionStatus(trackedExecutionStatus),
  );
  const concurrentActiveExecutionCount = concurrentRenderableFlowExecutionDetails.filter(
    (detail) => detail.status === "running",
  ).length;
  const missionControlExecutions = useMemo<FlowMissionExecutionOption[]>(() => {
    const knownExecutions = new Map<number, FlowMissionExecutionOption>();
    const concurrentIds = new Set(concurrentFlowExecutionIds);

    (latestFlowExecutions.data ?? []).forEach((execution) => {
      if (!concurrentIds.has(execution.id)) return;
      knownExecutions.set(execution.id, { id: execution.id, status: execution.status });
    });
    concurrentRenderableFlowExecutionDetails.forEach((execution) => {
      knownExecutions.set(execution.id, { id: execution.id, status: execution.status });
    });

    const liveExecutions = [...knownExecutions.values()]
      .filter((execution) => LIVE_EXECUTION_STATUSES.has(execution.status))
      .sort((left, right) => right.id - left.id);
    if (liveExecutions.length > 0) return liveExecutions;
    if (trackedExecution) {
      return [{ id: trackedExecution.id, status: trackedExecution.status }];
    }
    return [];
  }, [
    concurrentFlowExecutionIds,
    concurrentRenderableFlowExecutionDetails,
    latestFlowExecutions.data,
    trackedExecution,
  ]);
  const openMissionControlExecution = useCallback(
    (executionId: number) => {
      const path = `/executions/${executionId}`;
      if (dirty && !editorReadOnly) {
        setPendingNavigationPath(path);
        return;
      }
      navigate(path, { state: executionReturnState(workflow.id, "canvas") });
    },
    [dirty, editorReadOnly, navigate, workflow.id],
  );
  const missionControlMetrics = useMemo(() => {
    if (!trackedExecution || isEditingSuperNode) return null;
    const hasConcurrentActivity = concurrentRenderableFlowExecutionDetails.some(
      (execution) => execution.status === "running",
    );
    const metricExecutions = hasConcurrentActivity
      ? concurrentRenderableFlowExecutionDetails.filter((execution) => execution.status === "running")
      : [trackedExecution];
    const summary = concurrentExecutionMissionSummary(metricExecutions, executionClockTick);
    if (!summary) return null;
    return {
      status: summary.status,
      durationLabel: formatMissionDuration(summary.durationMs),
      completed: summary.completed,
      total: summary.total,
      progressPercent: summary.progressPercent,
      executionId: summary.executionId,
    };
  }, [
    concurrentRenderableFlowExecutionDetails,
    executionClockTick,
    isEditingSuperNode,
    trackedExecution,
  ]);
  const executionNoticeKey = trackedExecution?.id
    ? `execution-${trackedExecution.id}`
    : concurrentActiveExecutionCount > 0
      ? "execution-active"
      : undefined;
  const executionNoticeCompactLabel =
    concurrentActiveExecutionCount > 1
      ? `${concurrentActiveExecutionCount} ejec.`
      : trackedExecution?.id
        ? `#${trackedExecution.id}`
        : "1 ejec.";
  const concurrentExecutionsActive = concurrentActiveExecutionCount > 0;
  const trackedExecutionShowsActivity =
    trackedExecutionIsActive || recentSensorExecutionNoticeActive || concurrentExecutionsActive;
  const trackedSensorWaiting = Boolean(
    (trackedExecution?.node_executions ?? []).some(
      (node) =>
        node.return_code === SENSOR_WAITING_RETURN_CODE ||
        node.return_code === SENSOR_DISABLED_RETURN_CODE,
    ),
  );
  const canvasExecutionState: CanvasExecutionState = useMemo(() => {
    const baseFrame = "border-transparent";
    if ((workflow as WorkflowDetail & { is_active?: boolean }).is_active === false) {
      return {
        kind: "paused",
        label: "Flujo pausado",
        detail: "Los triggers y ejecuciones automáticas están detenidos.",
        className: "border-slate-300 bg-slate-100 text-slate-950 dark:border-slate-500/60 dark:bg-slate-950/95 dark:text-slate-50",
        frameClassName: "border-slate-400/35 shadow-[inset_0_0_0_1px_rgba(148,163,184,0.18)]",
        Icon: PauseCircle,
      };
    }
    if (trackedExecutionShowsActivity) {
      const sensorTriggered = isSensorTriggeredExecution(trackedExecution);
      const terminalButRecent = Boolean(
        trackedExecutionStatus && isTerminalExecutionStatus(trackedExecutionStatus),
      );
      return {
        kind: "running",
        label: sensorTriggered ? "Ejecución por sensor" : "Flujo ejecutándose",
        detail:
          concurrentActiveExecutionCount > 1
            ? `${concurrentActiveExecutionCount} ejecuciones en progreso en este canvas.`
            : trackedExecution
              ? terminalButRecent
                ? `Ejecución #${trackedExecution.id} actualizada en el canvas.`
                : `Ejecución #${trackedExecution.id} en progreso.`
              : "Ejecución en progreso.",
        className: "border-amber-300 bg-amber-100 text-amber-950 dark:border-amber-400/60 dark:bg-amber-950/95 dark:text-amber-50",
        frameClassName: "border-amber-400/45 shadow-[inset_0_0_0_1px_rgba(245,158,11,0.2),0_0_34px_rgba(245,158,11,0.08)]",
        Icon: Activity,
        pulse: true,
        noticeKey: executionNoticeKey,
        compactLabel: executionNoticeCompactLabel,
      };
    }
    if (nextActiveSchedule) {
      return {
        kind: "scheduled_waiting",
        label: "Scheduler activo",
        detail: `Próxima ejecución: ${nextActiveSchedule.next_run_at ? formatBogotaDate(nextActiveSchedule.next_run_at) : "sin próxima fecha"}.`,
        className: "border-indigo-300 bg-indigo-100 text-indigo-950 dark:border-indigo-400/60 dark:bg-indigo-950/95 dark:text-indigo-50",
        frameClassName: "border-indigo-400/35 shadow-[inset_0_0_0_1px_rgba(99,102,241,0.18),0_0_28px_rgba(99,102,241,0.06)]",
        Icon: Clock3,
      };
    }
    if (trackedExecutionStatus === "failed" || trackedExecutionStatus === "cancelled") {
      return {
        kind: "error",
        label: trackedExecutionStatus === "cancelled" ? "Ejecución cancelada" : "Ejecución con error",
        detail: trackedExecution ? `Última ejecución #${trackedExecution.id}.` : "Revisa el historial para más detalle.",
        className: "border-rose-300 bg-rose-100 text-rose-950 dark:border-rose-400/60 dark:bg-rose-950/95 dark:text-rose-50",
        frameClassName: "border-rose-400/40 shadow-[inset_0_0_0_1px_rgba(244,63,94,0.18)]",
        Icon: AlertTriangle,
        noticeKey: executionNoticeKey,
        compactLabel: trackedExecution?.id ? `#${trackedExecution.id}` : "Error",
      };
    }
    if (trackedExecutionStatus === "success" || trackedExecutionStatus === "skipped") {
      return {
        kind: "finished",
        label: trackedExecutionStatus === "skipped" ? "Ejecución sin cambios" : "Flujo finalizado",
        detail: trackedExecution ? `Última ejecución #${trackedExecution.id}.` : "Sin ejecución activa.",
        className: "border-emerald-300 bg-emerald-100 text-emerald-950 dark:border-emerald-400/60 dark:bg-emerald-950/95 dark:text-emerald-50",
        frameClassName: "border-emerald-400/30 shadow-[inset_0_0_0_1px_rgba(16,185,129,0.16)]",
        Icon: CheckCircle2,
        noticeKey: executionNoticeKey,
        compactLabel: trackedExecution?.id ? `#${trackedExecution.id}` : "OK",
      };
    }
    return {
      kind: "idle",
      label: "Canvas listo",
      detail: "Sin ejecución activa.",
      className: "border-line bg-bg-panel/90 text-ink-secondary",
      frameClassName: baseFrame,
      Icon: CheckCircle2,
    };
  }, [
    concurrentActiveExecutionCount,
    executionNoticeCompactLabel,
    executionNoticeKey,
    nextActiveSchedule,
    recentSensorExecutionNoticeActive,
    trackedExecution,
    trackedExecutionShowsActivity,
    trackedExecutionStatus,
    workflow,
  ]);
  const canvasSensorState: CanvasExecutionState = useMemo(() => {
    const baseFrame = "border-transparent";
    if (rootSensorSummary.active > 0 && (trackedSensorWaiting || rootSensorSummary.total > 0)) {
      const sensorLabel = rootSensorSummary.active === 1 ? "Sensor activo" : `${rootSensorSummary.active} sensores activos`;
      return {
        kind: "sensor_waiting",
        label: "Esperando próxima verificación",
        detail: `${sensorLabel}. Dagflow revisará la condición en segundo plano.`,
        className: "border-sky-300 bg-sky-100 text-sky-950 dark:border-sky-400/60 dark:bg-sky-950/95 dark:text-sky-50",
        frameClassName: "border-sky-400/40 shadow-[inset_0_0_0_1px_rgba(14,165,233,0.18),0_0_30px_rgba(14,165,233,0.07)]",
        Icon: Clock3,
        pulse: true,
      };
    }
    if (rootSensorSummary.total > 0 && rootSensorSummary.active === 0 && rootSensorSummary.paused > 0) {
      return {
        kind: "paused",
        label: "Sensor pausado",
        detail: "No se crearán nuevas ejecuciones hasta reactivarlo.",
        className: "border-slate-300 bg-slate-100 text-slate-950 dark:border-slate-500/60 dark:bg-slate-950/95 dark:text-slate-50",
        frameClassName: "border-slate-400/35 shadow-[inset_0_0_0_1px_rgba(148,163,184,0.18)]",
        Icon: PauseCircle,
      };
    }
    return {
      kind: "idle",
      label: "Sensores listos",
      detail: "Sin avisos de sensores.",
      className: "border-line bg-bg-panel/90 text-ink-secondary",
      frameClassName: baseFrame,
      Icon: CheckCircle2,
    };
  }, [rootSensorSummary, trackedSensorWaiting]);
  const canvasFrameState = canvasExecutionState.kind !== "idle" ? canvasExecutionState : canvasSensorState;

  const graphHealth =
    blockingGraphErrors.length > 0
      ? {
          icon: AlertTriangle,
          label: `${blockingGraphErrors.length} ${t("flow.structuralErrors")}`,
          className: "border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-500/35 dark:bg-rose-500/10 dark:text-rose-300",
        }
      : configurationIssues.length > 0
        ? {
            icon: AlertTriangle,
            label: `${configurationIssues.length} ${t("flow.pendingConfig")}`,
            className: "border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-500/35 dark:bg-amber-500/10 dark:text-amber-300",
          }
        : {
            icon: CheckCircle2,
            label: t("flow.graphReady"),
            className: "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-500/35 dark:bg-emerald-500/10 dark:text-emerald-300",
          };
  const graphHealthTone =
    blockingGraphErrors.length > 0
      ? "bg-rose-500"
      : configurationIssues.length > 0
        ? "bg-amber-500"
        : "bg-emerald-500";
  const canvasCommandToolbar = !editorReadOnly ? (
    <CanvasCommandToolbar
      compactChrome={compactChrome}
      isEditingSuperNode={isEditingSuperNode}
      activeSuperNodeId={activeSuperNodeId}
      activeSuperNodeLabel={activeSuperNodeLabel}
      activeSuperNodeRunDisabled={activeSuperNodeRunPending || activeSuperNodeRunUntilErrors.length > 0}
      activeSuperNodeResetDisabled={resetNodeRuntime.isPending}
      activeSuperNodeStopDisabled={activeSuperNodeCancellableExecutionIds.length === 0 || cancelFlowExecutions.isPending}
      activeSuperNodeRunPending={activeSuperNodeRunPending}
      activeSuperNodeResetPending={resetNodeRuntime.isPending}
      activeSuperNodeStopPending={cancelFlowExecutions.isPending}
      activeSuperNodeStopTitle={stopExecutionTitle(activeSuperNodeCancellableExecutionIds)}
      selectedNodeCount={selectedNodeCount}
      selectedEdgeCount={selectedEdgeCount}
      canSetSelectedEdgeConditions={canSetSelectedEdgeConditions}
      selectedNodesLabel={t("flow.selectedNodes")}
      canCreateSuperNode={selectedSuperNodeCandidateIds.length >= 2}
      selectedRootSuperNodeId={selectedRootSuperNodeId}
      hasSelectedRunnableNodes={hasSelectedRunnableNodes}
      selectedActionIsMulti={selectedActionIsMulti}
      selectedActionHasValidationIssues={selectedActionHasValidationIssues}
      selectedActionRunPending={selectedActionRunPending}
      selectedActionResetPending={selectedActionResetPending}
      selectedActionStopPending={cancelFlowExecutions.isPending}
      selectedActionStopDisabled={selectedCancellableExecutionIds.length === 0 || cancelFlowExecutions.isPending}
      selectedActionStopTitle={stopExecutionTitle(selectedCancellableExecutionIds)}
      duplicateSavePending={duplicateSavePending}
      showMiniMap={showMiniMap}
      showEdgeLabels={showEdgeLabels}
      canUndoCanvas={canUndoCanvas}
      canRedoCanvas={canRedoCanvas}
      rootSensorSummary={rootSensorSummary}
      rootSensorStatus={rootSensorStatus}
      sensorMenuOpen={sensorMenuOpen}
      sensorToolbarBusy={sensorToolbarBusy}
      sensorToolbarDisabled={toggleAllSensorStates.isPending}
      deleteSelectedLabel={independentSelectedEdgeIds.length > 0
        ? selectedNodeCount > 0
          ? tr("Eliminar selección", "Delete selection")
          : tr("Eliminar conexiones", "Delete connections")
        : t("flow.deleteSelected")}
      clearSelectionLabel={t("flow.clearSelection")}
      onExitSuperNode={exitSuperNode}
      onUndoCanvas={undoCanvas}
      onRedoCanvas={redoCanvas}
      onAutoLayout={autoLayout}
      onSensorMenuOpenChange={setSensorMenuOpen}
      onToggleAllSensors={(enabled) => toggleAllSensorStates.mutate({ enabled })}
      onRunActiveSuperNode={() => {
        if (activeSuperNodeId) runUntilNode.mutate(activeSuperNodeId);
      }}
      onResetActiveSuperNode={() => {
        if (activeSuperNodeId) resetNodeRuntime.mutate({ nodeKey: activeSuperNodeId, includeDownstream: true });
      }}
      onStopActiveSuperNode={() => cancelFlowExecutions.mutate(activeSuperNodeCancellableExecutionIds)}
      onOpenCreateSuperNodeDialog={openCreateSuperNodeDialog}
      onExtractSuperNodeContents={extractSuperNodeContents}
      onDuplicateSelectedNodes={duplicateSelectedNodes}
      onRunSelectedAction={() => {
        if (selectedActionIsMulti) {
          runSelectedNodes.mutate(selectedRunnableNodeIds);
          return;
        }
        const nodeKey = selectedRunnableNodeIds[0];
        if (nodeKey) runUntilNode.mutate(nodeKey);
      }}
      onResetSelectedAction={() => {
        if (selectedActionIsMulti) {
          resetSelectedNodesRuntime.mutate(selectedRunnableNodeIds);
          return;
        }
        const nodeKey = selectedRunnableNodeIds[0];
        if (nodeKey) resetNodeRuntime.mutate({ nodeKey, includeDownstream: true });
      }}
      onStopSelectedAction={() => cancelFlowExecutions.mutate(selectedCancellableExecutionIds)}
      onSetSelectedEdgeCondition={setSelectedEdgeCondition}
      onDeleteSelection={deleteCanvasSelection}
      onClearSelection={clearSelection}
      onToggleMiniMap={() => setShowMiniMap((value) => !value)}
      onToggleEdgeLabels={() => setShowEdgeLabelsPersisted((value) => !value)}
    />
  ) : null;
  const canvasResourceManagerContext = {
    ResourceTopIcon,
    activeCacheInventoryData,
    cacheInventory,
    canvasResourceSummary,
    compactLegacyCache,
    deleteCacheFiles,
    deleteNodeCache,
    formatResourceBytes,
    formatResourceCpuLoad,
    formatResourceNumber,
    formatResourceSeconds,
    knownNodeType,
    legacyCacheFiles,
    legacyCacheLabel,
    nodeCachePathsByKey,
    openEtlPreview,
    resourceActiveNodeCount,
    resourceHasCache,
    resourceLargestFile,
    resourceManagerOpen,
    resourceMeasuredNodeCount,
    resourceNodesByConsumption,
    resourcePeakRssLabel,
    resourcePeakRssNode,
    resourcePercent,
    resourceTopAccent,
    resourceTopCpuLabel,
    resourceTopCpuNode,
    resourceTopNode,
    resourceTopShare,
    resourceTopTypeLabel,
    resourceTotalBytes,
    selectedCacheBytes,
    selectedCachePaths,
    setResourceManagerOpen,
    setSelectedCachePaths,
    t,
    theme,
    workflow,
  };
  const createSuperNodeModalContext = {
    formId: "create-super-node-form",
    nameInputRef: superNodeNameInputRef,
    nodeCount: superNodeCreateSelectionIds.length,
    open: superNodeCreateSelectionIds.length >= 2,
    value: superNodeNameDraft,
    onClose: closeCreateSuperNodeDialog,
    onNameChange: setSuperNodeNameDraft,
    onSubmit: handleCreateSuperNodeSubmit,
  };
  const pendingDeletionNodes = pendingNodeDeletion?.scopeId ? superNodeNodes : nodes;
  const pendingExplicitEdgeIds = new Set(pendingNodeDeletion?.edgeIds);
  const pendingDeletionEdges = pendingNodeDeletion?.scopeId ? superNodeEdges : edges;
  const pendingDeletionPlan = pendingNodeDeletion
    ? planNodeDeletion(pendingDeletionNodes, pendingDeletionEdges.filter((edge) => !pendingExplicitEdgeIds.has(edge.id)),
      new Set(pendingNodeDeletion.nodeIds))
    : null;
  const pendingBridgeSource = pendingDeletionPlan?.bridge
    ? pendingDeletionNodes.find((node) => node.id === pendingDeletionPlan.bridge?.incoming.source)
    : null;
  const pendingBridgeTarget = pendingDeletionPlan?.bridge
    ? pendingDeletionNodes.find((node) => node.id === pendingDeletionPlan.bridge?.outgoing.target)
    : null;

  const resolveEditConflict = useMutation({
    mutationFn: async (action: "reload" | "copy") => {
      const currentWorkflow = savedDraftRef.current ?? workflow;
      if (action === "copy") {
        const payload = flowToPayload(nodesRef.current, edgesRef.current, canvasNotesRef.current);
        const suffix = ` (${tr("copia", "copy")})`;
        const created = await WorkflowsApi.create({
          name: `${currentWorkflow.name.slice(0, 255 - suffix.length)}${suffix}`,
          description: currentWorkflow.description,
          parameters: currentWorkflow.parameters,
        });
        try {
          const copied = await WorkflowsApi.saveGraph(created.id, { ...payload, base_revision: created.graph_revision ?? 0 });
          qc.setQueryData(["workflow", copied.id], copied);
          setDirty(false);
          setEditConflictOpen(false);
          navigate(`/workflows/${copied.id}`);
          toast.success(tr("Tu copia se guardó", "Your copy was saved"), copied.name);
        } catch (error) {
          await WorkflowsApi.remove(created.id).catch(() => undefined);
          throw error;
        }
        return;
      }
      await qc.cancelQueries({ queryKey: ["workflow", currentWorkflow.id], exact: true });
      const fresh = await WorkflowsApi.getFresh(currentWorkflow.id);
      if (isDraft) savedDraftRef.current = fresh;
      const next = workflowToFlow(fresh);
      const payload = flowToPayload(next.nodes, next.edges, next.canvasNotes);
      // Leave the old guard blocked: already queued writes still own it and
      // must never be upgraded to the newly loaded revision.
      revisionGuardRef.current = new WorkflowRevisionGuard(fresh.graph_revision ?? 0);
      nodesRef.current = next.nodes;
      edgesRef.current = next.edges;
      canvasNotesRef.current = next.canvasNotes;
      savedGraphSignatureRef.current = graphSignature(payload);
      savedGraphStructureSignatureRef.current = graphStructureSignature(payload);
      savedCanvasNotesSignatureRef.current = canvasNotesSignature(payload.canvas_notes);
      lastRemoteGraphSignatureRef.current = null;
      setNodes(next.nodes);
      setEdges(next.edges);
      setCanvasNotes(next.canvasNotes);
      setEditingNodeId(null);
      setActiveSuperNodeId(null);
      clearCanvasHistory();
      setDirty(false);
      setStructureDirty(false);
      setNotesDirty(false);
      structureTouchedRef.current = false;
      editConflictShownRef.current = false;
      setHasEditConflict(false);
      setEditConflictOpen(false);
      setAutoSaveStatus("saved");
      setAutoSaveError(null);
      qc.setQueryData(["workflow", currentWorkflow.id], fresh);
      void qc.invalidateQueries({ queryKey: ["workflow-editor-bootstrap", currentWorkflow.id], refetchType: "none" });
    },
  });

  return (
    <div
      className={
        "workflow-shell flex flex-col " +
        (immersiveMode
          ? "fixed inset-3 z-40 h-auto min-h-0 shadow-modal"
          : "workflow-shell-viewport")
      }
    >
      <div className="orchestration-topbar"
        data-mission={!showExecutionCanvas && Boolean(missionControlMetrics)}
        data-selection={!showExecutionCanvas && (selectedNodeCount > 0 || selectedEdgeCount > 0 || isEditingSuperNode)}>
        <div className="canvas-editor-status flex min-w-0 flex-wrap items-center gap-2">
          <div className="canvas-editor-identity flex min-w-0 items-center gap-3">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-line bg-bg-input text-brand-500 shadow-sm">
              <GitBranch className="h-3.5 w-3.5" />
            </div>
            <div className="min-w-0">
              <div className="truncate text-[11px] font-semibold uppercase tracking-wide text-ink-secondary">
                {showExecutionCanvas ? tr("Recorrido del flujo", "Execution path") : canvasTitle}
              </div>
              {!showExecutionCanvas && <div className="mt-0.5 flex items-center gap-2 text-[10px] text-ink-muted">
                <span>{canvasNodesRaw.length} {t("flow.nodesCount")}</span>
                <span className="h-1 w-1 rounded-full bg-line-strong" />
                <span>{canvasEdgesRaw.length} {t("flow.edgesCount")}</span>
                {isEditingSuperNode ? (
                  <>
                    <span className="h-1 w-1 rounded-full bg-line-strong" />
                    <span>{canvasSubtitle}</span>
                  </>
                ) : !(trackedExecutionIsActive || concurrentExecutionsActive) ? (
                  <>
                    <span className="h-1 w-1 rounded-full bg-line-strong" />
                    <span className="inline-flex items-center gap-1.5">
                      <span className={`h-1.5 w-1.5 rounded-full ${graphHealthTone}`} />
                      {graphHealth.label}
                    </span>
                  </>
                ) : null}
              </div>}
            </div>
          </div>
          {!showExecutionCanvas && missionControlMetrics ? (
            <>
              <span className="editor-toolbar-divider" aria-hidden="true" />
              <FlowMissionControl
                {...missionControlMetrics}
                executions={missionControlExecutions}
                onOpenExecution={openMissionControlExecution}
              />
            </>
          ) : null}
        </div>
        {!showExecutionCanvas && canvasCommandToolbar}
        <div className="canvas-editor-actions flex min-w-0 items-center justify-end gap-2">
          {!showExecutionCanvas && lastCanvasLaunch && onReviewExecution && (
            <button type="button" className="btn-secondary shrink-0" onClick={() => onReviewExecution(lastCanvasLaunch)}>
              {tr(`Ver corrida #${lastCanvasLaunch.run.id}`, `View run #${lastCanvasLaunch.run.id}`)}
            </button>
          )}
          <button
            type="button"
            className={isCanvasFullscreen ? "canvas-focus-button command-btn command-btn-active shrink-0" : "canvas-focus-button command-btn shrink-0"}
            onClick={() => setIsCanvasFullscreen((value) => !value)}
            aria-pressed={isCanvasFullscreen}
            aria-label={isCanvasFullscreen ? t("flow.exitFullscreen") : t("flow.enterFullscreen")}
            title={isCanvasFullscreen ? t("flow.exitFullscreen") : t("flow.enterFullscreen")}
          >
            {isCanvasFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            <span className="canvas-focus-label">{isCanvasFullscreen ? tr("Salir de foco", "Exit focus") : tr("Modo foco", "Focus mode")}</span>
          </button>
          <CanvasAutoSaveStatus
            readOnly={editorReadOnly}
            status={autoSaveStatus}
            error={autoSaveError}
            notesDirty={notesDirty}
            structureDirty={structureDirty}
            conflict={hasEditConflict}
            onResolveConflict={() => { resolveEditConflict.reset(); setEditConflictOpen(true); }}
            onRetry={() => {
              if (notesDirty && !structureDirty) {
                void autoSaveCanvasNotes();
                return;
              }
              void autoSaveCurrentGraph();
            }}
          />
        </div>
      </div>
      {showExecutionCanvas ? (
        <CanvasExecutionView workflowId={workflow.id} latestExecutionId={latestCanvasExecutionId}
          recentExecutions={latestFlowExecutions.data ?? []} selectedExecution={selectedCanvasExecution}
          onSelectExecution={selectCanvasExecution} active={active}
          loadingExecutions={latestFlowExecutions.isFetching} executionsError={latestFlowExecutions.error}
          onRefreshExecutions={() => void latestFlowExecutions.refetch()}
          theme={theme} showGrid={showGrid} showMiniMap={showMiniMap} initialSuperNodeKey={activeSuperNodeId}
          reviewRequest={reviewRequest} canConfigureNode={canConfigureReviewedNode} onConfigureNode={configureReviewedNode} />
      ) : (
      <div className="relative flex min-h-0 flex-1">
      {/* Palette */}
      {!editorReadOnly && !immersiveMode && (
        <CanvasPalette
          groups={paletteGroups}
          collapsed={paletteCollapsed}
          search={paletteSearch}
          activeGroupId={visiblePaletteGroupId}
          visibleGroups={visiblePaletteGroups}
          groupHelp={PALETTE_GROUP_HELP}
          theme={theme}
          t={t}
          onCollapsedChange={handlePaletteCollapsedChange}
          onSearchChange={setPaletteSearch}
          onActiveGroupChange={setActivePaletteGroupId}
          onNodeAdd={onPaletteNodeAdd}
          onNodeDragStart={(type) => {
            if (pendingPaletteDropRef.current) pendingPaletteDropRef.current.cancelled = true;
            pendingPaletteDropRef.current = null;
            paletteDragTypeRef.current = type;
            paletteLastHoverRef.current = null;
            paletteDropHandledRef.current = false;
            setPaletteInsertionEdgeId(null);
          }}
          onNodeDragEnd={onPaletteNodeDragEnd}
        />
      )}

      {/* Canvas */}
      <div className="relative min-w-0 flex-1" ref={wrapperRef}>
        {!isEditingSuperNode && canvasFrameState.kind !== "idle" && (
          <>
            <div
              className={
                "pointer-events-none absolute inset-0 z-10 border-2 transition-all duration-300 " +
                canvasFrameState.frameClassName +
                (canvasFrameState.pulse ? " animate-pulse" : "")
              }
            />
            {!missionControlMetrics ? (
              <CanvasStateNotice
                state={canvasExecutionState}
                side="left"
                sensorNoticeCollapsed={sensorNoticeCollapsed}
                onSensorNoticeCollapsedChange={setSensorNoticeCollapsedPersisted}
              />
            ) : null}
            <CanvasStateNotice
              state={canvasSensorState}
              side="right"
              sensorNoticeCollapsed={sensorNoticeCollapsed}
              onSensorNoticeCollapsedChange={setSensorNoticeCollapsedPersisted}
            />
          </>
        )}
        <CanvasContextMenus
          edgeMenu={edgeMenu}
          nodeMenu={nodeMenu}
          paneMenu={paneMenu}
          editorReadOnly={editorReadOnly}
          isEditingSuperNode={isEditingSuperNode}
          nodeMenuType={nodeMenuType}
          nodeMenuHasDatasetPreview={isDatasetProducerNodeType(nodeMenuType)}
          nodeMenuDatasetPreviewKey={
            ["etl_model_backtesting", "etl_data_quality_profile"].includes(nodeMenuType ?? "")
              ? "output_path"
              : null
          }
          nodeMenuHasTerminalPreview={nodeMenuHasTerminalPreview}
          nodeMenuPreviewKind={nodeMenuPreviewKind}
          nodeMenuRunDisabled={nodeMenuRunPending || nodeMenuRunUntilErrors.length > 0}
          nodeMenuResetDisabled={resetNodeRuntime.isPending}
          nodeMenuRunPending={nodeMenuRunPending}
          nodeMenuResetPending={resetNodeRuntime.isPending}
          deleteEdgeLabel={t("flow.deleteEdge")}
          deleteNodeLabel={t("flow.deleteNode")}
          onDeleteEdge={deleteEdgeFromMenu}
          onOpenEtlPreview={openEtlPreview}
          onOpenSensorPreview={openSensorPreview}
          onOpenLoopEndPreview={openLoopEndPreview}
          onOpenNodeConsolePreview={openNodeConsolePreview}
          onOpenQualityQueries={(nodeId) => {
            setNodeMenu(null);
            setQualityQueriesNodeId(nodeId);
          }}
          onAddLinkedCanvasNote={(nodeId) => {
            setNodeMenu(null);
            addLinkedCanvasNoteForNode(nodeId);
          }}
          onExtractSuperNodeContents={(nodeId) => {
            setNodeMenu(null);
            extractSuperNodeContents(nodeId);
          }}
          onRunNode={(nodeId) => {
            setNodeMenu(null);
            runNodeActionRef.current(nodeId);
          }}
          onResetNode={(nodeId) => {
            setNodeMenu(null);
            resetNodeActionRef.current(nodeId);
          }}
          onDeleteNode={deleteNodeFromMenu}
          onAddCanvasNote={addCanvasNote}
        />

        <CanvasFlowSurface
          key={`${workflow.id}:${activeSuperNodeId ?? "root"}`}
          workflowId={workflow.id}
          canvasId={activeSuperNodeId ?? "root"}
          nodes={reactFlowNodes}
          edges={canvasEdges}
          insertionTargetEdgeId={paletteInsertionEdgeId}
          readOnly={editorReadOnly}
          showGrid={showGrid}
          showMiniMap={showMiniMap}
          showEdgeLabels={showEdgeLabels}
          theme={theme}
          defaultEdgeType={defaultEdgeType}
          onViewLevelChange={handleCanvasViewLevelChange}
          onNodesChange={editorReadOnly ? undefined : onMixedNodesChange}
          onEdgesChange={editorReadOnly ? undefined : isEditingSuperNode ? onSuperEdgesChange : onEdgesChange}
          onConnect={editorReadOnly ? undefined : connectCanvasNodes}
          quickConnect={editorReadOnly ? undefined : {
            palette: quickConnectPalette,
            insideSuperNode: isEditingSuperNode,
            onChoose: onQuickConnectChoose,
          }}
          onNodeClick={(_, n) => {
            setSensorMenuOpen(false);
            if (!isCanvasNoteNodeId(n.id)) clearCanvasNoteSelection();
          }}
          onNodeDoubleClick={onNodeDoubleClick}
          onNodeMouseEnter={(_, node) => {
            if (!isCanvasNoteNodeId(node.id)) setHoveredCanvasNodeId(node.id);
          }}
          onNodeMouseLeave={(_, node) => {
            setHoveredCanvasNodeId((current) => current === node.id ? null : current);
          }}
          onNodeDragStart={editorReadOnly ? undefined : onNodeDragStart}
          onNodeDrag={editorReadOnly ? undefined : onNodeDrag}
          onNodeDragStop={editorReadOnly ? undefined : onNodeDragStop}
          onEdgeClick={editorReadOnly ? undefined : (event, e) => {
            setEdgeMenu(null);
            setNodeMenu(null);
            setPaneMenu(null);
            setSensorMenuOpen(false);
            if (event.metaKey || event.ctrlKey) return;
            if (isEditingSuperNode) {
              cycleSuperEdgeCondition(e.id);
              return;
            }
            cycleEdgeCondition(e.id);
          }}
          onEdgeContextMenu={editorReadOnly ? undefined : openEdgeMenu}
          onNodeContextMenu={openNodeMenu}
          onPaneContextMenu={editorReadOnly ? undefined : openPaneMenu}
          onPaneClick={() => {
            setEdgeMenu(null);
            setNodeMenu(null);
            setPaneMenu(null);
            setSensorMenuOpen(false);
            clearCanvasNoteSelection();
          }}
          onSelectionStart={handleSelectionStart}
          onSelectionEnd={handleSelectionEnd}
          onDrop={editorReadOnly ? undefined : onDrop}
          onDragOver={editorReadOnly ? undefined : onDragOver}
          onDragLeave={editorReadOnly ? undefined : onDragLeave}
        />
      </div>
      </div>
      )}

      <QualityQueriesDialog
        nodeKey={qualityQueriesNodeId}
        executionId={qualityQueriesExecutionId}
        onClose={() => setQualityQueriesNodeId(null)}
      />

      <Modal
        open={Boolean(pendingNodeDeletion)}
        onClose={() => setPendingNodeDeletion(null)}
        title={pendingExplicitEdgeIds.size > 0
          ? tr("Eliminar selección", "Delete selection")
          : tr("Eliminar nodos conectados", "Delete connected nodes")}
        widthClassName="max-w-lg"
        zIndexClassName="z-[90]"
        footer={
          <div className="flex w-full flex-wrap justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={() => setPendingNodeDeletion(null)}>
              {tr("Cancelar", "Cancel")}
            </button>
            <button type="button" className="btn-danger" onClick={() => {
              if (pendingNodeDeletion?.scopeId === activeSuperNodeId) {
                applyNodeDeletion(pendingNodeDeletion.nodeIds, false, pendingNodeDeletion.edgeIds);
              }
              setPendingNodeDeletion(null);
            }}>
              {pendingNodeDeletion?.nodeIds.length
                ? tr("Eliminar sin conectar", "Delete without reconnecting")
                : tr("Eliminar conexiones", "Delete connections")}
            </button>
            {pendingDeletionPlan?.bridge && (
              <button type="button" className="btn-primary" onClick={() => {
                if (pendingNodeDeletion?.scopeId === activeSuperNodeId) {
                  applyNodeDeletion(pendingNodeDeletion.nodeIds, true, pendingNodeDeletion.edgeIds);
                }
                setPendingNodeDeletion(null);
              }}>
                {tr("Conectar y eliminar", "Reconnect and delete")}
              </button>
            )}
          </div>
        }
      >
        <div className="space-y-2 text-sm leading-6 text-ink-secondary">
        {pendingExplicitEdgeIds.size > 0 && (
          <p>{pendingExplicitEdgeIds.size === 1
            ? tr("Se eliminará 1 conexión seleccionada.", "1 selected connection will be deleted.")
            : tr(`Se eliminarán ${pendingExplicitEdgeIds.size} conexiones seleccionadas.`, `${pendingExplicitEdgeIds.size} selected connections will be deleted.`)}</p>
        )}
        {Boolean(pendingNodeDeletion?.nodeIds.length) && <p>
          {pendingDeletionPlan?.bridge
            ? tr(
                `¿Deseas conectar «${String((pendingBridgeSource?.data as SfNodeData | undefined)?.label ?? pendingBridgeSource?.id ?? "") }» con «${String((pendingBridgeTarget?.data as SfNodeData | undefined)?.label ?? pendingBridgeTarget?.id ?? "") }» al eliminar los ${pendingNodeDeletion?.nodeIds.length ?? 0} nodos seleccionados? También se cerrará el espacio entre ellos cuando sea seguro.`,
                `Reconnect “${String((pendingBridgeSource?.data as SfNodeData | undefined)?.label ?? pendingBridgeSource?.id ?? "") }” to “${String((pendingBridgeTarget?.data as SfNodeData | undefined)?.label ?? pendingBridgeTarget?.id ?? "") }” when deleting the ${pendingNodeDeletion?.nodeIds.length ?? 0} selected nodes? The gap will also close when safe.`,
              )
            : pendingDeletionPlan?.hasExternalConnections
              ? tr(
                  "La selección tiene conexiones externas, pero no hay una ruta única y segura para unir los nodos restantes. Puedes eliminar sin conectar o cancelar.",
                  "The selection has external connections, but there is no single safe route between the remaining nodes. You can delete without reconnecting or cancel.",
                )
              : tr("También se eliminarán los nodos seleccionados.", "The selected nodes will also be deleted.")}
        </p>}
        {pendingDeletionPlan?.additionalNodeIds.map((id) => {
          const node = pendingDeletionNodes.find((item) => item.id === id);
          const label = String((node?.data as SfNodeData | undefined)?.label ?? id);
          return <p key={id} className="rounded-md border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-ink-primary">
            {tr(
              `También se eliminará «${label}» para no dejar un cierre de loop sin inicio.${pendingDeletionPlan.tailBridge ? " Su continuación quedará conectada." : ""}`,
              `“${label}” will also be deleted to avoid leaving a loop end without its start.${pendingDeletionPlan.tailBridge ? " Its continuation will be reconnected." : ""}`,
            )}
          </p>;
        })}
        </div>
      </Modal>

      <Suspense fallback={null}>
        <CreateSuperNodeModal ctx={createSuperNodeModalContext} />
      </Suspense>

      {!editorReadOnly && editingNode && initialNodeForm && (
        <Suspense
          fallback={
            <Modal
              open={editingNodeId !== null}
              onClose={() => setEditingNodeId(null)}
              title={tr("Configurar nodo", "Configure node")}
              widthClassName="max-w-lg"
            >
              <div className="flex min-h-32 items-center justify-center text-sm font-semibold text-ink-secondary">
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                <T es={"Preparando configuración..."} en={"Preparing configuration..."} />
              </div>
            </Modal>
          }
        >
          <NodeConfigModal
            open={editingNodeId !== null}
            initialField={configurationField?.nodeKey === editingNode.id ? configurationField.field : undefined}
            onClose={() => { setEditingNodeId(null); setConfigurationField(null); }}
            type={(editingNode.data as SfNodeData).type}
            initial={initialNodeForm}
            developmentAccess={workflow.development_mode && developmentConsole.isSuccess && developmentConsole.isFetchedAfterMount
              ? developmentConsole.data : undefined}
            workflowId={workflow.id}
            canResolveOwnerResources={workflow.access_level === "owner"}
            workflowParameters={evaluateWorkflowParameters(workflow.parameters ?? {})}
            etlInputOptions={editingNodeEtlInputOptions}
            onPersistNexoConnections={
              (editingNode.data as SfNodeData).type === "nexo" && !isDraft && !activeSuperNodeId
                ? () => persistGraphForNodeOperation(editingNode.id)
                : undefined
            }
            onPrepareNexoInput={
              (editingNode.data as SfNodeData).type === "nexo" && !isDraft && !activeSuperNodeId
                ? (nodeKey) => {
                    if (!editingNodeEtlInputOptions.some((item) => item.nodeId === nodeKey) ||
                        launchTargetsArePending([nodeKey], localRunLaunchNodeKeys)) {
                      return Promise.reject(new Error(tr("Revisa si la tabla sigue conectada o en ejecución.",
                        "Check whether the table is still connected or running.")));
                    }
                    return runUntilNode.mutateAsync({ nodeKey, keepEditorOpen: true, forceRerunTarget: true });
                  }
                : undefined
            }
            emailAttachmentOptions={editingNodeEmailAttachmentOptions}
            sensorControlTargetOptions={editingNodeSensorControlTargetOptions}
            sensorOutputParameters={editingNodeSensorOutputParameters}
            nodeKey={editingNode.id}
            internalNode={isEditingSuperNode}
            nodeDatabaseId={Number((editingNode.data as SfNodeData).node_id) || null}
            runtimeExecutionId={flowExecutionNodeByKey.get(editingNode.id)?.execution_id ?? null}
            onPreviewLoopEnd={() => {
              setEditingNodeId(null);
              openLoopEndPreview(editingNode.id);
            }}
            onSave={(state) => {
              if (!editingNodeId) return;
              const savedNodeId = editingNodeId;
              if (activeSuperNodeId) {
                const previousInternalNode = superNodeNodesRef.current.find((node) => node.id === editingNodeId);
                const previousInternalData = previousInternalNode?.data as SfNodeData | undefined;
                const runtimeConfigurationChanged = Boolean(
                  previousInternalData &&
                    runtimeConfigurationSignature(previousInternalData) !==
                      runtimeConfigurationSignature(state),
                );
                const nextNodes = superNodeNodesRef.current.map((node) => {
                  if (node.id !== editingNodeId) return node;
                  const updated = applyNodeFormStateToFlowNode(node, state);
                  return runtimeConfigurationChanged
                    ? { ...updated, data: clearCanvasNodeRuntimeData(updated.data as SfNodeData) }
                    : updated;
                });
                const editedType = previousInternalData?.type;
                const sensorOutputMode = normalizeSensorOutputMode(state.config);
                const nextEdges = editedType === "sensor"
                  ? superNodeEdgesRef.current.filter((edge) => {
                      if (edge.source !== editingNodeId) return true;
                      const condition = conditionForFlowEdge(edge, "sensor");
                      return sensorOutputMode === "both" ||
                        (sensorOutputMode === "true" && condition === "on_success") ||
                        (sensorOutputMode === "false" && condition === "on_failure");
                    })
                  : superNodeEdgesRef.current;
                setSuperNodeGraph(nextNodes, nextEdges, true);
                if (runtimeConfigurationChanged) {
                  const invalidatedNodeKeys = downstreamNodeKeys(
                    activeSuperNodeId,
                    edgesRef.current,
                    true,
                  );
                  forgetTerminalNodeExecutions(invalidatedNodeKeys);
                  const invalidatedKeySet = new Set(invalidatedNodeKeys);
                  const rootNodes = nodesRef.current.map((node) =>
                    invalidatedKeySet.has(node.id)
                      ? { ...node, data: clearCanvasNodeRuntimeData(node.data as SfNodeData) }
                      : node,
                  );
                  nodesRef.current = rootNodes;
                  setNodes(rootNodes);
                  clearNodeRuntimeCascade(activeSuperNodeId, 0, {
                    nodes: rootNodes,
                    edges: edgesRef.current,
                    canvasNotes: canvasNotesRef.current,
                  }, true);
                }
                setEditingNodeId(null);
                window.requestAnimationFrame(() => updateNodeInternals(savedNodeId));
                return;
              }
              const previousNode = nodesRef.current.find((node) => node.id === editingNodeId);
              const previousData = previousNode?.data as SfNodeData | undefined;
              const runtimeConfigurationChanged = Boolean(
                previousData &&
                  runtimeConfigurationSignature(previousData) !==
                    runtimeConfigurationSignature(state),
              );
              const sensorOutputMode = normalizeSensorOutputMode(state.config);
              const nextEdges = previousData?.type === "sensor"
                ? edgesRef.current.filter((edge) => {
                    if (edge.source !== editingNodeId) return true;
                    const condition = conditionForFlowEdge(edge, "sensor");
                    return sensorOutputMode === "both" ||
                      (sensorOutputMode === "true" && condition === "on_success") ||
                      (sensorOutputMode === "false" && condition === "on_failure");
                  })
                : edgesRef.current;
              const invalidatedNodeKeys = runtimeConfigurationChanged
                ? downstreamNodeKeys(editingNodeId, nextEdges, true)
                : [];
              const invalidatedKeySet = new Set(invalidatedNodeKeys);
              captureCanvasHistory();
              if (runtimeConfigurationChanged) forgetTerminalNodeExecutions(invalidatedNodeKeys);
              const updatedNodes = nodesRef.current.map((n) => {
                const updated = n.id === editingNodeId ? applyNodeFormStateToFlowNode(n, state) : n;
                return invalidatedKeySet.has(n.id)
                  ? { ...updated, data: clearCanvasNodeRuntimeData(updated.data as SfNodeData) }
                  : updated;
              });
              const nextNodes = updatedNodes;
              nodesRef.current = nextNodes;
              edgesRef.current = nextEdges;
              setNodes(nextNodes);
              setEdges(nextEdges);
              if (runtimeConfigurationChanged) {
                clearNodeRuntimeCascade(editingNodeId, 0, {
                  nodes: nextNodes,
                  edges: nextEdges,
                  canvasNotes: canvasNotesRef.current,
                }, true);
              }
              markStructureDirty();
              setEditingNodeId(null);
              window.requestAnimationFrame(() => updateNodeInternals(savedNodeId));
            }}
            onDelete={() => {
              if (editingNodeId) requestNodeDeletion([editingNodeId]);
            }}
            onRunFromNode={
              !isDraft && editingNodeId &&
              !launchTargetsArePending([editingNodeId], localRunLaunchNodeKeys)
                ? (options) => {
                    return runUntilNode.mutateAsync({
                      nodeKey: editingNodeId,
                      superNodeKey: activeSuperNodeId ?? undefined,
                      keepEditorOpen: Boolean(options?.keepEditorOpen),
                      stateOverride: options?.stateOverride,
                      runtimeStateOverride: options?.runtimeStateOverride,
                      forceRerunTarget: options?.forceRerunTarget,
                    });
                  }
                : undefined
            }
            onRunFromNodeLabel={tr("Ejecutar", "Execute")}
            onRunFromNodeTitle={tr("Ejecuta este nodo y reutiliza caché disponible en las dependencias anteriores.", "Run this node and reuse cache available in previous dependencies.")}
          />
        </Suspense>
      )}

      <SubWorkflowDrawer
        node={subWorkflowPreviewNode}
        canvasNoteToNode={canvasNoteToReactFlowNode}
        fitViewMaxZoom={CANVAS_FIT_VIEW_MAX_ZOOM}
        nodeTypes={FLOW_NODE_TYPES}
        onClose={() => setSubWorkflowPreviewNodeId(null)}
        onConfigure={() => {
          if (subWorkflowPreviewNode) {
            setEditingNodeId(subWorkflowPreviewNode.id);
            setSubWorkflowPreviewNodeId(null);
          }
        }}
        workflowToFlow={workflowToFlow}
      />

      <Modal
        open={editConflictOpen}
        title={tr("El flujo cambió en otra pestaña", "The workflow changed in another tab")}
        onClose={() => { if (!resolveEditConflict.isPending) setEditConflictOpen(false); }}
        closeOnBackdrop={!resolveEditConflict.isPending}
        closeOnEscape={!resolveEditConflict.isPending}
        widthClassName="max-w-xl"
        zIndexClassName="z-[170]"
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className="btn-secondary" disabled={resolveEditConflict.isPending} onClick={() => setEditConflictOpen(false)}>
              {tr("Seguir revisando", "Keep reviewing")}
            </button>
            <button type="button" className="btn-secondary" disabled={resolveEditConflict.isPending} onClick={() => resolveEditConflict.mutate("reload")}>
              {tr("Cargar versión actual", "Load current version")}
            </button>
            <button type="button" className="btn-primary" disabled={resolveEditConflict.isPending} onClick={() => resolveEditConflict.mutate("copy")}>
              {resolveEditConflict.isPending ? tr("Procesando...", "Processing...") : tr("Guardar mi copia", "Save my copy")}
            </button>
          </div>
        }
      >
        <div className="space-y-3 text-sm leading-6 text-ink-secondary">
          <p>{tr("Tus cambios siguen en esta pestaña y no reemplazaron la versión guardada. El autoguardado está detenido hasta que resuelvas este conflicto.", "Your changes remain in this tab and have not replaced the saved version. Autosave is paused until you resolve this conflict.")}</p>
          <p>{tr("Puedes conservarlos como otro flujo. Si cargas la versión actual, se reemplazarán los cambios de esta pestaña.", "You can keep them as another workflow. Loading the current version replaces this tab's changes.")}</p>
          {resolveEditConflict.isError && <p role="alert" className="text-rose-600 dark:text-rose-300">{friendlyErrorMessage(resolveEditConflict.error, tr("No se pudo completar la acción. Tus cambios siguen disponibles.", "Could not complete the action. Your changes are still available."))}</p>}
        </div>
      </Modal>

      <Modal
        open={showIncompleteSaveWarning}
        onClose={() => setShowIncompleteSaveWarning(false)}
        title={t("flow.incompleteSaveTitle")}
        widthClassName="max-w-xl"
        footer={
          <>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setShowIncompleteSaveWarning(false)}
            >
              {t("flow.incompleteSaveCancel")}
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={save.isPending}
              onClick={() => {
                setShowIncompleteSaveWarning(false);
                save.mutate();
              }}
            >
              {save.isPending ? t("flow.saving") : t("flow.incompleteSaveConfirm")}
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <div className="font-medium">
                {configurationIssues.length} {t("flow.incompleteSaveCount")}
              </div>
              <div className="mt-1 text-amber-700 dark:text-amber-100/90">
                {t("flow.incompleteSaveBody")}
              </div>
            </div>
          </div>
          <ul className="max-h-44 space-y-1 overflow-y-auto text-sm text-ink-secondary">
            {configurationIssues.slice(0, 6).map((issue, index) => (
              <li key={`${issue.code}-${issue.node_key ?? index}`} className="flex gap-2">
                <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500 dark:bg-amber-400" />
                <span>{issue.message}</span>
              </li>
            ))}
          </ul>
        </div>
      </Modal>

      <Modal
        open={Boolean(pendingNavigationPath)}
        onClose={() => setPendingNavigationPath(null)}
        title={t("flow.unsaved")}
        widthClassName="max-w-lg"
        footer={
          <>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setPendingNavigationPath(null)}
            >
              <T es={"Permanecer"} en={"Stay"} />
            </button>
            <button
              type="button"
              className="btn-primary"
              onClick={() => {
                const path = pendingNavigationPath;
                if (isDraft) draftDiscardedRef.current = true;
                setPendingNavigationPath(null);
                if (path) navigate(path, { state: executionReturnState(workflow.id, "canvas") });
              }}
            >
              <T es={"Salir sin guardar"} en={"Exit without saving"} />
            </button>
          </>
        }
      >
        <p className="text-sm leading-6 text-ink-secondary">
          {t("flow.unsavedExit")}
        </p>
      </Modal>

      <Suspense fallback={null}>
        <SensorPreviewModal ctx={sensorPreviewModalContext} />
      </Suspense>

      <NodeConsolePreviewModal
        open={nodeConsoleOpen}
        onClose={closeSparkyConsolePreview}
        title={`Previsualizar consola · ${sparkyConsoleNodeLabel}`}
        nodeLabel={sparkyConsoleNodeLabel}
        subtitle={sparkyConsoleSourceLabel}
        statusClassName={sparkyConsoleSnapshot.statusClassName}
        statusLabel={sparkyConsoleSnapshot.statusLabel}
        runLabel={sparkyConsoleSnapshot.runLabel}
        runDescription={sparkyConsoleSnapshot.runDescription}
        live={sparkyConsoleSnapshot.live}
        loading={nodeConsoleLoadingLogs}
        fetching={sparkyConsoleRecentExecutionFetching}
        lines={sparkyConsoleSnapshot.lines}
        outputOnly={sparkyConsoleSnapshot.outputOnly}
        hasOlderLogs={nodeConsoleHasOlderLogs}
        loadingOlderLogs={nodeConsoleLoadingOlderLogs}
        onLoadOlderLogs={loadOlderNodeConsoleLogs}
        onRefresh={refreshSparkyConsolePreview}
      />

      <Suspense fallback={null}>
        <CanvasResourceManagerModal ctx={canvasResourceManagerContext} />
      </Suspense>

      <Suspense fallback={null}>
        <EtlPreviewModal ctx={{
          ...etlPreviewModalContext,
          transform: editorReadOnly || isDraft ? undefined : { workflowId: workflow.id, onSave: saveDatasetTransform },
        }} />
      </Suspense>

      <LoopEndPreviewModal
        key={`${loopEndPreviewNodeId ?? "none"}:${loopEndPreviewExecutionId ?? "latest"}`}
        nodeKey={loopEndPreviewNodeId}
        nodeLabel={loopEndPreviewLabel}
        workflowId={workflow.id}
        executionId={loopEndPreviewExecutionId}
        onClose={() => setLoopEndPreviewNodeId(null)}
      />

      <ExecutionStartedModal
        execution={startedExecution}
        onClose={() => setStartedExecution(null)}
        navigationState={executionReturnState(workflow.id, "canvas")}
      />
    </div>
  );
}

export function FlowEditor({
  workflow,
  onDraftSaved,
  active = true,
  readOnly = false,
  onRunWorkflow,
  runWorkflowPending,
  runWorkflowPreparing,
  canRunWorkflow,
  compactChrome,
  activeExecutionId,
  canvasView,
  resourceManagerOpen,
  onResourceManagerOpenChange,
  onCanvasResourceSummaryChange,
  configurationTarget,
  reviewRequest,
  onReviewExecution,
  onShowDesign,
}: {
  workflow: WorkflowDetail;
  onDraftSaved?: DraftSaved;
  active?: boolean;
  readOnly?: boolean;
  onRunWorkflow?: () => void;
  runWorkflowPending?: boolean;
  runWorkflowPreparing?: boolean;
  canRunWorkflow?: boolean;
  compactChrome?: boolean;
  activeExecutionId?: number | null;
  canvasView?: "design" | "execution";
  resourceManagerOpen?: boolean;
  onResourceManagerOpenChange?: (open: boolean) => void;
  onCanvasResourceSummaryChange?: (summary: CanvasResourceSummary) => void;
  configurationTarget?: ConfigurationTarget;
  reviewRequest?: CanvasReviewRequest | null;
  onReviewExecution?: (request: CanvasReviewRequest) => void;
  onShowDesign?: () => void;
}) {
  return (
    <ReactFlowProvider>
      <FlowEditorInner
        workflow={workflow}
        onDraftSaved={onDraftSaved}
        active={active}
        readOnly={readOnly}
        onRunWorkflow={onRunWorkflow}
        runWorkflowPending={runWorkflowPending}
        runWorkflowPreparing={runWorkflowPreparing}
        canRunWorkflow={canRunWorkflow}
        compactChrome={compactChrome}
        activeExecutionId={activeExecutionId}
        canvasView={canvasView}
        resourceManagerOpen={resourceManagerOpen}
        onResourceManagerOpenChange={onResourceManagerOpenChange}
        onCanvasResourceSummaryChange={onCanvasResourceSummaryChange}
        configurationTarget={configurationTarget}
        reviewRequest={reviewRequest}
        onReviewExecution={onReviewExecution}
        onShowDesign={onShowDesign}
      />
    </ReactFlowProvider>
  );
}
