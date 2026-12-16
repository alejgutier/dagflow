import { focusConfigurationField } from "../../../lib/resourceConfiguration";
import { NodeDependencyContext } from "./components/NodeDependencyCheck";
import { InputContractConfig } from "./components/InputContractConfig";
import { T, useTr } from "../../../lib/i18n";
import { Suspense, lazy, type MouseEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  BarChart3,
  CalendarDays,
  CheckCircle2,
  CheckSquare,
  Columns2,
  Copy,
  Download,
  FileCode2,
  FolderOpen,
  GitBranch,
  Globe,
  GripVertical,
  Hash,
  KeyRound,
  ListTree,
  Loader2,
  Maximize2,
  Minimize2,
  Play,
  Plus,
  RefreshCw,
  Repeat2,
  Route,
  Save,
  Search,
  ShieldAlert,
  ShieldCheck,
  Ship,
  Square,
  Star,
  Table2,
  Terminal,
  X,
} from "lucide-react";

import { useLanguage } from "../../../lib/i18n";
import { inferProjectName } from "../../../lib/projectIdentity";
import { ConfirmDialog } from "../../../components/ConfirmDialog";
import { BranchConfig } from "./components/BranchConfig";
import { FlowControlConfig } from "./components/FlowControlConfig";
import { HumanApprovalConfig } from "./components/HumanApprovalConfig";
import { OutputTablesConfig } from "./components/OutputTablesConfig";
import { HttpRequestConfig } from "./components/HttpRequestConfig";
import { NodeRetrySettings } from "./components/NodeRetrySettings";
import { NodeConfigFooter } from "./components/NodeConfigFooter";
import { ShellCommandConfig } from "./components/ShellCommandConfig";
import { LoopEndConfig } from "./components/LoopEndConfig";
import { LoopStartConfig } from "./components/LoopStartConfig";
import { SensorControlConfig } from "./components/SensorControlConfig";
import { NodeConfigGuidePanel } from "./components/NodeConfigGuidePanel";
import {
  EtlColumnChecklist,
  EtlInputSchemaSummary,
  EtlLineagePanel,
  EtlNodeGuidePanel,
} from "./components/EtlSupportPanels";
import { WaitNodeConfig } from "./components/WaitNodeConfig";
import { isValidWaitSeconds } from "./nodeConfig/waitDuration";
import { TableIngestionStatsConfig } from "./components/TableIngestionStatsConfig";
import { qualityConfigErrors } from "./dataQualityLz";
import { monthlyLoopPreview, usesMonthlyRange } from "./nodeConfig/loopPeriods";
import { NexoHost } from "./components/NexoHost";
import { isEtlNodeType } from "./nodeContracts";
import type { EtlNodeConfigContext } from "./components/etl/EtlTransformContext";
import {
  ExecutionsApi,
  EtlApi,
  IntegrationConnectionsApi,
  ProjectsApi,
  SecretsApi,
  VariablesApi,
  WorkflowsApi,
} from "../../../lib/api";
import { openExecutionStream } from "../../../lib/stream";
import {
  collectGlobalVariableReferences,
  collectLoopVariableReferences,
} from "../../../lib/variables";
import type {
  Execution,
  EtlRuntimeState,
  ModelScoringDiagnostic,
  DevelopmentConsole,
  NodeType,
  ProjectSource,
} from "../../../lib/types";
import type { EtlNodeSchema } from "./etlSchema";
import { NODE_META } from "./nodeTypes";

import type {
  EtlAttachmentOption,
  EtlDatasetOption,
  InlineProjectForm,
  NodeFormState,
  SensorControlTargetOption,
  SensorOutputParameterOption,
} from "./nodeConfig/types";
export type { EtlAttachmentOption, EtlDatasetOption, NodeFormState, SensorControlTargetOption, SensorOutputParameterOption } from "./nodeConfig/types";
import { useSendEmailController } from "./nodeConfig/useSendEmailController";
import { collectParameterReferences, workflowParameterDisplayValue } from "./nodeConfig/parameters";
import {
  ADD_COLUMN_MODES,
  AGGREGATION_OPTIONS,
  BACKTESTING_DEFAULT_METRIC_KEYS,
  BACKTESTING_ENGINE_OPTIONS,
  BACKTESTING_ENGINE_KEY_SET,
  BACKTESTING_METRICS,
  BACKTESTING_METRIC_KEY_SET,
  DATASET_COMPARISON_TOGGLES,
  DATA_TYPE_OPTIONS,
  FILTER_OPERATOR_OPTIONS,
  JOIN_HOW_OPTIONS,
  KEEP_DUPLICATE_OPTIONS,
  MODEL_SCORING_EXTENSIONS,
  MODEL_SCORING_FORMATS,
  UNION_MAX_INPUT_ROWS,
  UNION_HOW_OPTIONS,
  aggregationWarning,
  applyJoinKeyRows,
  applySortRows,
  backtestingValidationMessages,
  cleanFilterRows,
  clampBacktestingThreshold,
  compatibleDtypes,
  completeEntriesToMapping,
  completeFilterRows,
  csvList,
  durationSummary,
  entriesToMapping,
  etlNodeIdFromPath,
  etlOutputToken,
  etlSingleInputPathKey,
  filterRows,
  formatBacktestingThreshold,
  inferOutputExtension,
  isEtlNode,
  joinKeyRows,
  listRows,
  mappingEntries,
  moveListItem,
  normalizeEtlConfigForSave,
  parseCsvList,
  patchAggregationRow,
  selectedUnionOptions,
  sortRows,
  suggestComparableColumnRows,
  suggestJoinKeyRows,
  suggestedCastMapping,
  suggestedCastType,
  suggestedGroupAggregations,
  textInputValue,
  toggleListItem,
  unionColumnMatrix,
  unionInputRows,
} from "./nodeConfig/etlConfig";
import { HARBOR_OPERATIONS, HARBOR_PARTITION_MODES, SPARKY_HOSTNAMES } from "./nodeConfig/harborSparkyConfig";
import {
  emptyInlineProjectForm,
  normalizeExecutionEntryPoint,
  projectErrorMessage,
  pythonScriptConfigWithItems,
} from "./nodeConfig/pythonConfig";
import {
  LOOP_ITERATION_MODES,
  SENSOR_INGESTION_MODES,
  SENSOR_INTERVAL_UNITS,
  normalizeLoopIterationMode,
  normalizeSensorIngestionMode,
  normalizeSensorType,
  splitSensorInterval,
} from "./nodeConfig/sensorLoopConfig";
import { clearRemovedNodePolicy, normalizeNodeStateForSave } from "./nodeConfig/saveConfig";
import { guideCopy, guideRequiredItems } from "./nodeConfig/guide";
import { useQueryLzController } from "./nodeConfig/useQueryLzController";
import { usePythonScriptController } from "./nodeConfig/usePythonScriptController";
import { useNodeConfigDrawerWidth, useVariableReferenceHighlighter } from "./nodeConfig/useNodeConfigShell";
import { useCdpJobController } from "./nodeConfig/useCdpJobController";

const AtlasConfig = lazy(() =>
  import("./components/AtlasConfig").then((module) => ({ default: module.AtlasConfig })),
);
const DataQualityLzConfig = lazy(() =>
  import("./components/DataQualityLzConfig").then((module) => ({ default: module.DataQualityLzConfig })),
);
const CdpJobConfig = lazy(() =>
  import("./components/CdpJobConfig").then((module) => ({ default: module.CdpJobConfig })),
);
const EtlNodeConfig = lazy(() =>
  import("./components/EtlNodeConfig").then((module) => ({ default: module.EtlNodeConfig })),
);
const ModelScoringDiagnosticPanel = lazy(() =>
  import("./components/ModelScoringDiagnosticPanel").then((module) => ({
    default: module.ModelScoringDiagnosticPanel,
  })),
);
const PythonProjectConfig = lazy(() =>
  import("./components/PythonProjectConfig").then((module) => ({ default: module.PythonProjectConfig })),
);
const SemanticNodeConfig = lazy(() =>
  import("./components/SemanticNodeConfig").then((module) => ({ default: module.SemanticNodeConfig })),
);
const ParadoxNodeConfig = lazy(() => import("./components/ParadoxNodeConfig"));
const MimicNodeConfig = lazy(() =>
  import("./components/MimicNodeConfig").then((module) => ({ default: module.MimicNodeConfig })),
);
const PythonScriptConfig = lazy(() =>
  import("./components/PythonScriptConfig").then((module) => ({ default: module.PythonScriptConfig })),
);
const PythonScriptFullscreen = lazy(() =>
  import("./components/PythonScriptConfig").then((module) => ({ default: module.PythonScriptFullscreen })),
);
const SparkyConfig = lazy(() =>
  import("./components/SparkyConfig").then((module) => ({ default: module.SparkyConfig })),
);
const HarborConfig = lazy(() =>
  import("./components/HarborConfig").then((module) => ({ default: module.HarborConfig })),
);
const SensorConfig = lazy(() =>
  import("./components/SensorConfig").then((module) => ({ default: module.SensorConfig })),
);
const QueryLzConfig = lazy(() =>
  import("./components/QueryLzConfig").then((module) => ({ default: module.QueryLzConfig })),
);
const SendEmailConfig = lazy(() =>
  import("./components/SendEmailConfig").then((module) => ({ default: module.SendEmailConfig })),
);
const SendEmailPreviewPortals = lazy(() =>
  import("./components/SendEmailPreviewPortals").then((module) => ({ default: module.SendEmailPreviewPortals })),
);

export function NodeConfigModal({
  open,
  onClose,
  onSave,
  onDelete,
  onRunFromNode,
  onRunFromNodeLabel,
  onRunFromNodeTitle,
  nodeKey,
  initialField,
  internalNode = false,
  nodeDatabaseId,
  runtimeExecutionId,
  onPreviewLoopEnd,
  type,
  initial,
  workflowId,
  developmentAccess,
  canResolveOwnerResources = false,
  workflowParameters = {},
  etlInputOptions = [],
  onPrepareNexoInput,
  onPersistNexoConnections,
  emailAttachmentOptions,
  sensorControlTargetOptions = [],
  sensorOutputParameters = [],
}: {
  open: boolean;
  onClose: () => void;
  onSave: (state: NodeFormState) => void;
  onDelete?: () => void;
  onRunFromNode?: (options?: {
    keepEditorOpen?: boolean;
    stateOverride?: NodeFormState;
    runtimeStateOverride?: NodeFormState;
    forceRerunTarget?: boolean;
  }) => Promise<Execution> | Execution | void;
  onRunFromNodeLabel?: string;
  onRunFromNodeTitle?: string;
  nodeKey?: string | null;
  initialField?: string;
  internalNode?: boolean;
  nodeDatabaseId?: number | null;
  runtimeExecutionId?: number | null;
  onPreviewLoopEnd?: () => void;
  type: NodeType;
  initial: NodeFormState;
  workflowId?: number;
  developmentAccess?: DevelopmentConsole;
  canResolveOwnerResources?: boolean;
  workflowParameters?: Record<string, unknown>;
  etlInputOptions?: EtlDatasetOption[];
  onPrepareNexoInput?: (nodeKey: string) => Promise<Execution>;
  onPersistNexoConnections?: () => Promise<void>;
  emailAttachmentOptions?: EtlAttachmentOption[];
  sensorControlTargetOptions?: SensorControlTargetOption[];
  sensorOutputParameters?: SensorOutputParameterOption[];
}) {
  const qc = useQueryClient();
  const { language, t } = useLanguage();
  const tr = useTr();
  const nodeTypeLabel = t(NODE_META[type].labelKey);
  const [state, setState] = useState<NodeFormState>(initial);
  const [showCreateProject, setShowCreateProject] = useState(false);
  const [showRetries, setShowRetries] = useState(false);
  const [guideExpanded, setGuideExpanded] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [newProject, setNewProject] = useState<InlineProjectForm>(emptyInlineProjectForm);
  const [createProjectError, setCreateProjectError] = useState<string | null>(null);
  const [scriptPickError, setScriptPickError] = useState<string | null>(null);
  const [showParameterValues, setShowParameterValues] = useState(false);
  const [renameDraftColumn, setRenameDraftColumn] = useState("");
  const [renameDraftName, setRenameDraftName] = useState("");
  const [castDraftColumn, setCastDraftColumn] = useState("");
  const [castDraftType, setCastDraftType] = useState("");
  const [backtestingEmptySegmentRows, setBacktestingEmptySegmentRows] = useState(0);
  const [backtestingThresholdDraft, setBacktestingThresholdDraft] = useState(() => formatBacktestingThreshold(initial.config.threshold ?? 0.5));
  const nodeConfigRootRef = useRef<HTMLDivElement | null>(null);
  const { drawerWidth, startDrawerResize } = useNodeConfigDrawerWidth(type, open);
  const loadedInitialSignature = useRef<string | null>(null);
  const initialSignature = useMemo(() => {
    try {
      return JSON.stringify({ type, initial });
    } catch {
      return `${type}:${initial.name}`;
    }
  }, [initial, type]);

  useEffect(() => {
    if (open) setGuideExpanded(false);
  }, [initialSignature, open]);

  useEffect(() => {
    if (!open) {
      loadedInitialSignature.current = null;
      return;
    }
    if (loadedInitialSignature.current === initialSignature) return;
    loadedInitialSignature.current = initialSignature;
    setState(initial);
    setShowCreateProject(false);
    setShowRetries(false);
    setNewProject(emptyInlineProjectForm());
    setCreateProjectError(null);
    setRenameDraftColumn("");
    setRenameDraftName("");
    setCastDraftColumn("");
    setCastDraftType("");
    setBacktestingEmptySegmentRows(0);
    setBacktestingThresholdDraft(formatBacktestingThreshold(initial.config.threshold ?? 0.5));
    setShowParameterValues(false);
  }, [initial, initialSignature, open]);

  const projects = useQuery({
    queryKey: ["projects"],
    queryFn: ProjectsApi.list,
    enabled: type === "python_project",
  });

  const secrets = useQuery({
    queryKey: ["secrets"],
    queryFn: SecretsApi.list,
    enabled: type === "python_project" || type === "run_cdp_job" || type === "harbor" || type === "sparky",
  });
  const globalVariables = useQuery({
    queryKey: ["variables"],
    queryFn: VariablesApi.list,
    enabled: open,
    staleTime: 60_000,
  });

  const workflows = useQuery({
    queryKey: ["workflows"],
    queryFn: WorkflowsApi.list,
    enabled: type === "sub_workflow",
  });
  const connections = useQuery({
    queryKey: ["integration-connections"],
    queryFn: IntegrationConnectionsApi.list,
    enabled:
      type === "send_email" ||
      type === "query_lz" ||
      type === "table_ingestion_stats" ||
      type === "data_quality_lz" ||
      type === "sensor" ||
      type === "harbor" ||
      type === "sparky" ||
      type === "python_project" ||
      type === "run_cdp_job",
  });
  const impalaConnections = useMemo(
    () =>
      (connections.data ?? []).filter(
        (connection) => connection.provider === "impala_odbc",
      ),
    [connections.data],
  );
  const activeSecrets = useMemo(
    () => (secrets.data ?? []).filter((secret) => secret.is_active),
    [secrets.data],
  );
  const activeVariableKeys = useMemo(
    () => new Set((globalVariables.data ?? []).filter((variable) => variable.is_active).map((variable) => variable.key)),
    [globalVariables.data],
  );
  const variablesLoaded = Boolean(globalVariables.data);
  const usedVariableKeys = useMemo(() => collectGlobalVariableReferences(state.config), [state.config]);
  const usedLoopVariableKeys = useMemo(() => collectLoopVariableReferences(state.config), [state.config]);
  const missingVariableKeys = useMemo(
    () => (variablesLoaded ? usedVariableKeys.filter((key) => !activeVariableKeys.has(key)) : []),
    [activeVariableKeys, usedVariableKeys, variablesLoaded],
  );
  const cdpJob = useCdpJobController({
    initialConfig: initial.config,
    initialSignature,
    open,
    setState,
    state,
    sensorOutputParameters,
    tr,
    type,
    workflowParameters,
  });

	  useEffect(() => {
    const needsImpala =
      type === "query_lz" ||
      type === "table_ingestion_stats" ||
      type === "data_quality_lz" ||
      (type === "sensor" && String(state.config.sensor_type ?? "query_lz_ingestion") !== "recurrence");
    if (!open || !needsImpala || state.config.connection_id || impalaConnections.length === 0) {
      return;
    }
    setState((current) => ({
      ...current,
      config: { ...current.config, connection_id: impalaConnections[0].id },
    }));
	  }, [open, type, state.config.connection_id, state.config.sensor_type, impalaConnections]);

  useVariableReferenceHighlighter({
    activeVariableKeys,
    config: state.config,
    open,
    rootRef: nodeConfigRootRef,
    variablesLoaded,
  });

  const createProject = useMutation({
    mutationFn: (payload: InlineProjectForm) =>
      ProjectsApi.create({
        name: inferProjectName(payload.source, payload.local_path, payload.repo_url),
        source: payload.source,
        local_path: payload.source === "local" ? payload.local_path.trim() : null,
        repo_url: payload.source === "azure_devops" ? payload.repo_url.trim() : null,
        repo_branch:
          payload.source === "azure_devops" ? payload.repo_branch.trim() || "master" : "master",
        azure_pat:
          payload.source === "azure_devops" && payload.azure_pat.trim()
            ? payload.azure_pat.trim()
            : null,
        entry_point: normalizeExecutionEntryPoint(payload.entry_point, payload.run_as_module) || null,
        run_as_module: payload.run_as_module,
        default_args: payload.default_args.trim() || null,
        install_requirements: true,
        install_requirements_policy: "missing_only",
        upgrade_requirements: false,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["projects"] });
    },
  });

  const setCfg = (k: string, v: unknown) =>
    setState((s) => ({ ...s, config: { ...s.config, [k]: v } }));
  const setCfgMany = (patch: Record<string, unknown>) =>
    setState((s) => ({ ...s, config: { ...s.config, ...patch } }));
  const queryLzController = useQueryLzController({
    open,
    type,
    state,
    setState,
    setCfg,
    workflowId,
    nodeKey: nodeKey ?? undefined,
    initialSignature,
    onRunFromNode,
    tr,
  });

  const sendEmail = useSendEmailController({
    emailAttachmentOptions,
    etlInputOptions,
    initialSignature,
    open,
    setCfg,
    setState,
    state,
    tr,
    type,
  });

  const {
    activePythonScript,
    activePythonScriptDirty,
    activePythonScriptEditor,
    activePythonScriptNeedsFirstSave,
    addPythonScriptDraft,
    dirtyPythonScriptCount,
    loadPythonScriptFile,
    movePythonScriptItem,
    patchPythonScriptEditor,
    pickPythonScript,
    pythonEditorHeaderActions,
    pythonScriptEditors,
    pythonScriptFileName,
    pythonScriptFullscreen,
    pythonScriptIsFullscreen,
    pythonScriptItems,
    pythonScriptPane,
    pythonScriptSplitView,
    removePythonScriptItem,
    renderPythonPackagesPanel,
    renderPythonTerminalPanel,
    saveDirtyPythonScriptFiles,
    savePythonScriptFilePending,
    setActivePythonScriptId,
    setPythonScriptFullscreen,
    setPythonScriptPane,
    setPythonScriptSplitView,
    updatePythonScriptItem,
  } = usePythonScriptController({
    open,
    type,
    initialSignature,
    state,
    setState,
    setCfg,
    tr,
    language,
    onRunFromNode,
    onRunFromNodeTitle,
    setScriptPickError,
  });
  const setEtlCfg = (k: string, v: unknown) =>
    setState((s) => {
      const config = { ...s.config, [k]: v };
      return { ...s, config };
    });
  const setEtlCfgMany = (patch: Record<string, unknown>) =>
    setState((s) => ({ ...s, config: { ...s.config, ...patch } }));
  const setEtlDatasetCfg = (pathKey: string, nodeId: string, nodeKey?: string) =>
    setState((s) => ({
      ...s,
      config: {
        ...s.config,
        ...(nodeKey ? { [nodeKey]: nodeId } : {}),
        [pathKey]: nodeId ? etlOutputToken(nodeId) : "",
      },
    }));
  const singleInputPathKey = etlSingleInputPathKey(type);
  useEffect(() => {
    if (!open || etlInputOptions.length !== 1) return;
    const sourceId = etlInputOptions[0].nodeId;
    setState((previous) => {
      const config = previous.config;
      if (config.input_node_key || config.dataset_node_key || (singleInputPathKey && config[singleInputPathKey])) return previous;
      if (type === "loop_start") return { ...previous, config: { ...config, input_node_key: sourceId, dataset_node_key: sourceId } };
      if (!singleInputPathKey) return previous;
      return { ...previous, config: { ...config, input_node_key: sourceId, [singleInputPathKey]: etlOutputToken(sourceId) } };
    });
  }, [open, etlInputOptions, singleInputPathKey, type]);
  const selectedSingleInputNodeId = singleInputPathKey
    ? String(
        state.config.input_node_key ??
          etlNodeIdFromPath(state.config[singleInputPathKey]) ??
          "",
      )
    : "";
  const selectedSingleInputOption = selectedSingleInputNodeId
    ? etlInputOptions.find((option) => option.nodeId === selectedSingleInputNodeId) ?? null
    : null;

  const selectedInputColumns = useQuery({
    queryKey: [
      "etl-input-columns",
      workflowId,
      selectedSingleInputOption?.nodeId,
      selectedSingleInputOption?.type,
      selectedSingleInputOption?.config,
    ],
    queryFn: async () => {
      if (!workflowId || !selectedSingleInputOption) return [];
      const schema = await EtlApi.schema({
        workflow_id: workflowId,
        node_key: selectedSingleInputOption.nodeId,
        node_type: selectedSingleInputOption.type,
        config: selectedSingleInputOption.config ?? {},
        prefer_config: true,
      });
      return schema.columns;
    },
    enabled: Boolean(open && workflowId && selectedSingleInputOption && !selectedSingleInputOption.schema?.columns.length),
    staleTime: 20_000,
    retry: 1,
  });
  const availableColumns = selectedSingleInputOption?.schema?.columns?.length
    ? selectedSingleInputOption.schema.columns
    : selectedInputColumns.data ?? [];
  const availableColumnsKey = availableColumns.join("\u0001");
  const availableSchema = selectedSingleInputOption?.schema?.schema ?? {};
  const loopMode = type === "loop_start"
    ? normalizeLoopIterationMode(state.config.iteration_mode ?? "range")
    : "";
  const selectedLoopInputNodeId = type === "loop_start"
    ? String(state.config.input_node_key ?? state.config.dataset_node_key ?? "").trim()
    : "";
  const selectedLoopInputOption = type === "loop_start"
    ? selectedLoopInputNodeId
      ? etlInputOptions.find((option) => option.nodeId === selectedLoopInputNodeId) ?? null
      : null
    : null;
  const loopInputColumns = useQuery({
    queryKey: [
      "loop-input-columns",
      workflowId,
      selectedLoopInputOption?.nodeId,
      selectedLoopInputOption?.type,
      selectedLoopInputOption?.config,
    ],
    queryFn: async () => {
      if (!workflowId || !selectedLoopInputOption) return [];
      const schema = await EtlApi.schema({
        workflow_id: workflowId,
        node_key: selectedLoopInputOption.nodeId,
        node_type: selectedLoopInputOption.type,
        config: selectedLoopInputOption.config ?? {},
        prefer_config: true,
      });
      return schema.columns;
    },
    enabled: Boolean(
      open &&
        type === "loop_start" &&
        loopMode === "dataset_column" &&
        workflowId &&
        selectedLoopInputOption &&
        !selectedLoopInputOption.schema?.columns.length,
    ),
    staleTime: 20_000,
    retry: 1,
  });
  const loopAvailableColumns = selectedLoopInputOption?.schema?.columns?.length
    ? selectedLoopInputOption.schema.columns
    : loopInputColumns.data ?? [];
  const loopAvailableColumnsSignature = loopAvailableColumns.join("\u0001");
  useEffect(() => {
    if (!open || type !== "loop_start" || loopMode !== "dataset_column" || !selectedLoopInputOption) return;
    const patch: Record<string, unknown> = {};
    if (!selectedLoopInputNodeId) {
      patch.input_node_key = selectedLoopInputOption.nodeId;
      patch.dataset_node_key = selectedLoopInputOption.nodeId;
    }
    const selectedColumn = String(state.config.iteration_column ?? "").trim();
    if (!selectedColumn && loopAvailableColumns.length > 0) {
      patch.iteration_column = loopAvailableColumns[0];
    }
    if (Object.keys(patch).length === 0) return;
    setState((s) => ({ ...s, config: { ...s.config, ...patch } }));
  }, [
    loopAvailableColumnsSignature,
    loopMode,
    open,
    selectedLoopInputNodeId,
    selectedLoopInputOption?.nodeId,
    state.config.iteration_column,
    type,
  ]);
  const backtestingWarnings = type === "etl_model_backtesting"
    ? backtestingValidationMessages(state.config, availableColumns, availableSchema, tr)
    : [];
  const backtestingYTrueColumn = String(state.config.y_true_column ?? state.config.target_column ?? state.config.target ?? "");
  const backtestingYProbaColumn = String(
    state.config.y_proba_column ?? state.config.score_column ?? state.config.proba_column ?? state.config.score ?? "",
  );
  const backtestingYPredColumn = String(
    state.config.y_pred_column ?? state.config.prediction_column ?? state.config.pred_column ?? state.config.prediction ?? "",
  );
  const backtestingPeriodColumn = String(state.config.period_column ?? "").trim();
  const rawBacktestingSegmentColumns =
    Array.isArray(state.config.segment_columns) && state.config.segment_columns.length
      ? state.config.segment_columns
      : state.config.segment_column;
  const backtestingSegmentColumns = (
    Array.isArray(rawBacktestingSegmentColumns)
      ? rawBacktestingSegmentColumns.map((item) => String(item ?? "").trim()).filter(Boolean)
      : parseCsvList(csvList(rawBacktestingSegmentColumns ?? ""))
  ).filter((column) => !availableColumns.length || availableColumns.includes(column)).slice(0, 3);
  const visibleBacktestingColumn = (column: string) =>
    availableColumns.length && column && availableColumns.includes(column) ? column : "";
  const backtestingVisibleYTrueColumn = visibleBacktestingColumn(backtestingYTrueColumn);
  const backtestingVisibleYProbaColumn = visibleBacktestingColumn(backtestingYProbaColumn);
  const backtestingVisibleYPredColumn = visibleBacktestingColumn(backtestingYPredColumn);
  const backtestingVisiblePeriodColumn = visibleBacktestingColumn(backtestingPeriodColumn);
  const backtestingRequiredColumnsReady = Boolean(
    availableColumns.length &&
      backtestingYTrueColumn &&
      backtestingYProbaColumn &&
      availableColumns.includes(backtestingYTrueColumn) &&
      availableColumns.includes(backtestingYProbaColumn),
  );
  const selectedBacktestingColumns = [
    backtestingYTrueColumn,
    backtestingYProbaColumn,
    backtestingYPredColumn,
    backtestingPeriodColumn,
    ...backtestingSegmentColumns,
  ].filter(Boolean);
  const backtestingColumnOptions = (currentValue: string) => {
    const used = new Set(selectedBacktestingColumns.filter((column) => column !== currentValue));
    return availableColumns.filter((column) => column === currentValue || !used.has(column));
  };
  const backtestingSegmentSlots = [
    ...backtestingSegmentColumns.map((column, index) => ({
      id: `segment-${index}-${column}`,
      column,
      persistedIndex: index,
    })),
    ...Array.from({ length: backtestingEmptySegmentRows }, (_, index) => ({
      id: `segment-empty-${index}`,
      column: "",
      persistedIndex: null,
    })),
  ].slice(0, 3);
  const rawBacktestingMetricKeys = Array.isArray(state.config.metrics)
    ? state.config.metrics
    : BACKTESTING_DEFAULT_METRIC_KEYS;
  const backtestingMetricKeys = Array.from(
    new Set(
      rawBacktestingMetricKeys
        .map((item) => String(item ?? "").trim().toLowerCase())
        .filter((item) => BACKTESTING_METRIC_KEY_SET.has(item)),
    ),
  );
  const activeBacktestingMetricKeys = backtestingMetricKeys.length
    ? backtestingMetricKeys
    : BACKTESTING_DEFAULT_METRIC_KEYS;
  const activeBacktestingMetricSet = new Set(activeBacktestingMetricKeys);
  const activeBacktestingEngine = BACKTESTING_ENGINE_KEY_SET.has(String(state.config.engine ?? "").trim().toLowerCase())
    ? String(state.config.engine).trim().toLowerCase()
    : "polars";
  const setBacktestingMetricEnabled = (metricKey: string, enabled: boolean) => {
    const current = activeBacktestingMetricKeys.filter((key) => BACKTESTING_METRIC_KEY_SET.has(key));
    const next = enabled
      ? Array.from(new Set([...current, metricKey]))
      : current.filter((key) => key !== metricKey);
    if (!next.length) return;
    setEtlCfg("metrics", BACKTESTING_DEFAULT_METRIC_KEYS.filter((key) => next.includes(key)));
  };
  const backtestingThresholdValue = clampBacktestingThreshold(state.config.threshold ?? 0.5);
  const backtestingUsesExplicitPrediction = Boolean(backtestingYPredColumn);
  const setBacktestingThresholdValue = (value: number) => {
    const next = clampBacktestingThreshold(value);
    setEtlCfg("threshold", next);
    setBacktestingThresholdDraft(formatBacktestingThreshold(next));
  };
  const updateBacktestingThresholdDraft = (value: string) => {
    const normalized = value.replace(",", ".").trim();
    if (normalized === "") {
      setBacktestingThresholdDraft("");
      return;
    }
    if (!/^(?:0(?:\.\d*)?|1(?:\.0*)?|\.\d*)$/.test(normalized)) return;
    const numeric = Number(normalized);
    setBacktestingThresholdDraft(normalized);
    if (Number.isFinite(numeric) && numeric >= 0 && numeric <= 1) {
      setEtlCfg("threshold", numeric);
    }
  };
  const commitBacktestingThresholdDraft = () => {
    const numeric = Number(backtestingThresholdDraft);
    if (Number.isFinite(numeric) && numeric >= 0 && numeric <= 1) {
      const next = clampBacktestingThreshold(numeric);
      setEtlCfg("threshold", next);
      setBacktestingThresholdDraft(formatBacktestingThreshold(next));
      return;
    }
    setBacktestingThresholdDraft(formatBacktestingThreshold(state.config.threshold ?? 0.5));
  };
  useEffect(() => {
    if (!open || type !== "etl_model_backtesting" || !availableColumns.length) return;
    const validColumns = new Set(availableColumns);
    const keepColumn = (value: unknown) => {
      const text = String(value ?? "").trim();
      return text && validColumns.has(text) ? text : "";
    };
    const parseSegments = (value: unknown, usedColumns: Set<string>) =>
      (Array.isArray(value)
        ? value.map((item) => String(item ?? "").trim()).filter(Boolean)
        : parseCsvList(csvList(value ?? "")))
        .filter((column) => validColumns.has(column))
        .filter((column) => {
          if (usedColumns.has(column)) return false;
          usedColumns.add(column);
          return true;
        })
        .slice(0, 3);

    setState((current) => {
      const config = current.config;
      const usedColumns = new Set<string>();
      const takeColumn = (value: unknown) => {
        const text = keepColumn(value);
        if (!text || usedColumns.has(text)) return "";
        usedColumns.add(text);
        return text;
      };
      const target = takeColumn(config.y_true_column ?? config.target_column ?? config.target);
      const score = takeColumn(config.y_proba_column ?? config.score_column ?? config.proba_column ?? config.score);
      const prediction = takeColumn(config.y_pred_column ?? config.prediction_column ?? config.pred_column ?? config.prediction);
      const period = takeColumn(config.period_column);
      const rawSegments =
        Array.isArray(config.segment_columns) && config.segment_columns.length
          ? config.segment_columns
          : config.segment_column;
      const segments = parseSegments(rawSegments, usedColumns);
      const nextConfig = {
        ...config,
        y_true_column: target,
        target_column: target,
        y_proba_column: score,
        score_column: score,
        y_pred_column: prediction,
        period_column: period,
        segment_column: segments[0] ?? "",
        segment_columns: segments,
      };
      const changed =
        String(config.y_true_column ?? "") !== target ||
        String(config.target_column ?? "") !== target ||
        String(config.y_proba_column ?? "") !== score ||
        String(config.score_column ?? "") !== score ||
        String(config.y_pred_column ?? "") !== prediction ||
        String(config.period_column ?? "") !== period ||
        String(config.segment_column ?? "") !== (segments[0] ?? "") ||
        JSON.stringify(config.segment_columns ?? []) !== JSON.stringify(segments);
      return changed ? { ...current, config: nextConfig } : current;
    });
  }, [availableColumnsKey, open, type]);
  useEffect(() => {
    if (type !== "etl_model_backtesting") {
      setBacktestingEmptySegmentRows(0);
      return;
    }
    setBacktestingEmptySegmentRows((current) => Math.min(current, Math.max(0, 3 - backtestingSegmentColumns.length)));
  }, [backtestingSegmentColumns.length, type]);
	  const scoringFeatures = Array.isArray(state.config.feature_columns)
	    ? state.config.feature_columns.map((item) => String(item ?? "")).filter(Boolean)
	    : parseCsvList(csvList(state.config.feature_columns ?? state.config.columns ?? ""));
	  const scoringFeatureSource = String(
	    state.config.feature_source ?? (scoringFeatures.length ? "manual" : "auto"),
	  );
	  const scoringUsesManualFeatures = scoringFeatureSource === "manual";
	  const scoringPredictionColumn = String(state.config.prediction_column ?? "");
	  const scoringProbaColumn = String(state.config.proba_column ?? state.config.score_column ?? "");
	  const scoringBucketColumn = String(state.config.bucket_column ?? "");
	  const scoringSklearnPolicy = String(state.config.sklearn_version_policy ?? "warn");
	  const scoringFeatureSet = new Set(scoringFeatures);
  const scoringFeaturesKey = scoringFeatures.join("\u0001");
  const modelScoringAutoInspectKeyRef = useRef("");
  const modelScoringDiagnostic = useMutation<
    ModelScoringDiagnostic,
    any,
    { metadataOnly?: boolean; modelPath?: string; modelFormat?: string } | void
  >({
    mutationFn: async (variables) => {
      if (!workflowId) throw new Error("Guarda o abre el flujo antes de diagnosticar el modelo.");
      const metadataOnly = Boolean(variables?.metadataOnly);
      return EtlApi.diagnoseModelScoring({
        workflow_id: workflowId,
        node_key: nodeKey ?? undefined,
        config: state.config,
        input_schema: availableSchema,
        metadata_only: metadataOnly,
      });
    },
    onSuccess: (diagnostic, variables) => {
      const expectedModelPath = String(variables?.modelPath ?? state.config.model_path ?? "").trim();
      setState((current) => {
        const currentModelPath = String(current.config.model_path ?? "").trim();
        if (expectedModelPath && currentModelPath !== expectedModelPath) return current;
        const patch: Record<string, unknown> = {};
        const detectedVersion = String(diagnostic.model.detected_sklearn_version ?? "").trim();
        const installedVersion = String(
          diagnostic.model.runtime?.installed_sklearn_version ?? diagnostic.model.current_sklearn_version ?? "",
        ).trim();
        if (detectedVersion) {
          patch.detected_sklearn_version = detectedVersion;
          patch.sklearn_artifact_version = detectedVersion;
        }
        if (installedVersion) {
          patch.sklearn_runtime_version = installedVersion;
        }
        const detectedFeatures = Array.isArray(diagnostic.model.feature_columns)
          ? diagnostic.model.feature_columns.map((item) => String(item ?? "").trim()).filter(Boolean)
          : [];
        const currentFeatures = Array.isArray(current.config.feature_columns)
          ? current.config.feature_columns.map((item) => String(item ?? "").trim()).filter(Boolean)
          : parseCsvList(csvList(current.config.feature_columns ?? current.config.columns ?? ""));
        const currentFeatureSource = String(
          current.config.feature_source ?? (currentFeatures.length ? "manual" : "auto"),
        ).trim().toLowerCase();
        if (detectedFeatures.length && currentFeatureSource !== "manual") {
          patch.feature_source = "auto";
          patch.feature_columns = detectedFeatures;
        }
        const changed = Object.entries(patch).some(([key, value]) => JSON.stringify(current.config[key]) !== JSON.stringify(value));
        return changed ? { ...current, config: { ...current.config, ...patch } } : current;
      });
    },
  });
  useEffect(() => {
    if (type !== "etl_model_scoring") return;
    modelScoringDiagnostic.reset();
    modelScoringAutoInspectKeyRef.current = "";
  }, [
    availableColumns.join("\u0001"),
    scoringBucketColumn,
    scoringFeatureSource,
    scoringFeaturesKey,
    scoringSklearnPolicy,
    state.config.model_format,
    state.config.model_path,
    type,
  ]);
  useEffect(() => {
    if (!open || type !== "etl_model_scoring" || !workflowId) return;
    const modelPath = String(state.config.model_path ?? "").trim();
    if (!modelPath) return;
    const modelFormat = String(state.config.model_format ?? "auto").trim() || "auto";
    const key = [
      workflowId,
      nodeKey ?? "",
      modelPath,
      modelFormat,
      availableColumnsKey,
      scoringBucketColumn,
      scoringFeatureSource,
      scoringFeaturesKey,
      scoringSklearnPolicy,
    ].join("\u0002");
    if (modelScoringAutoInspectKeyRef.current === key) return;
    modelScoringAutoInspectKeyRef.current = key;
    const timer = window.setTimeout(() => {
      // PKL/joblib artifacts must be inspected by their versioned isolated
      // runtime. The packaged host intentionally does not bundle every
      // sklearn estimator, so metadata-only unpickling can report a false
      // "missing features" result (for example sklearn.ensemble).
      modelScoringDiagnostic.mutate({ metadataOnly: false, modelPath, modelFormat });
    }, 450);
    return () => window.clearTimeout(timer);
  }, [
    availableColumnsKey,
    nodeKey,
    open,
    scoringBucketColumn,
    scoringFeatureSource,
    scoringFeaturesKey,
    scoringSklearnPolicy,
    state.config.model_format,
    state.config.model_path,
    type,
    workflowId,
  ]);
  const scoringDiagnostic = modelScoringDiagnostic.data;
  const scoringArtifactSklearnVersion =
    scoringDiagnostic?.model.detected_sklearn_version ||
    String(state.config.sklearn_artifact_version ?? state.config.detected_sklearn_version ?? "");
  const scoringRuntimeSklearnVersion =
    scoringDiagnostic?.model.runtime?.installed_sklearn_version ||
    scoringDiagnostic?.model.current_sklearn_version ||
    String(state.config.sklearn_runtime_version ?? "");
  const addScoringFeature = (column?: string) => {
    const nextColumn = String(column ?? "").trim();
    const fallback = availableColumns.find((item) => !scoringFeatureSet.has(item)) ?? "";
    const value = nextColumn || fallback;
    if (!value) {
      setEtlCfg("feature_columns", [...scoringFeatures, ""]);
      return;
    }
    if (!scoringFeatureSet.has(value)) setEtlCfg("feature_columns", [...scoringFeatures, value]);
  };
  const updateScoringFeature = (index: number, column: string) => {
    const next = [...scoringFeatures];
    next[index] = column;
    setEtlCfg("feature_columns", next.filter((item, itemIndex) => item || itemIndex === index));
  };
  const moveScoringFeature = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= scoringFeatures.length) return;
    const next = [...scoringFeatures];
    [next[index], next[target]] = [next[target], next[index]];
    setEtlCfg("feature_columns", next);
  };
  const schemaForDataset = (pathKey: string, nodeKey: string, _defaultIndex = 0) => {
    const nodeId = String(
      state.config[nodeKey] ??
        etlNodeIdFromPath(state.config[pathKey]) ??
        "",
    );
    return etlInputOptions.find((option) => option.nodeId === nodeId)?.schema;
  };
  const columnsForDataset = (pathKey: string, nodeKey: string, defaultIndex = 0) =>
    schemaForDataset(pathKey, nodeKey, defaultIndex)?.columns ?? [];
  const selectedUnionDatasetOptions = selectedUnionOptions(state.config.input_paths, etlInputOptions);
  const unionMatrix = unionColumnMatrix(selectedUnionDatasetOptions);
  const pickEtlFile = useMutation({
    mutationFn: (payload: { key: string; extensions: string[] }) =>
      ProjectsApi.pickFile(String(state.config[payload.key] ?? "") || null, payload.extensions),
    onMutate: () => setScriptPickError(null),
    onSuccess: (result, payload) => {
      if (result.path) {
        setEtlCfg(payload.key, result.path);
      } else if (result.error) {
        setScriptPickError(result.error);
      }
    },
    onError: (error: any) => {
      setScriptPickError(
        error?.response?.data?.detail ??
          error?.message ??
          tr("No se pudo abrir el explorador.", "Could not open the file picker."),
      );
    },
  });
  const pickEtlSaveFile = useMutation({
    mutationFn: (payload: { key: string; extension: string }) =>
      ProjectsApi.pickSaveFileWithFallback(String(state.config[payload.key] ?? "") || null, payload.extension),
    onMutate: () => setScriptPickError(null),
    onSuccess: (result, payload) => {
      if (result.path) {
        setEtlCfg(payload.key, result.path);
      } else if (result.error) {
        setScriptPickError(result.error);
      }
    },
    onError: (error: any) => {
      setScriptPickError(
        error?.response?.data?.detail ??
          error?.message ??
          tr("No se pudo abrir el selector de guardado.", "Could not open the save picker."),
      );
    },
  });
  const sensorType = normalizeSensorType(state.config.sensor_type);
  const sensorIngestionMode = normalizeSensorIngestionMode(
    state.config.ingestion_mode ??
      (state.config.expected_dates && !state.config.target_sql ? "parameters" : "reference_table"),
  );
  const guideProjectEntryPoint = showCreateProject
    ? newProject.entry_point
    : projects.data?.find((project) => project.id === Number(state.config.project_id))?.entry_point;
  const guideItems = useMemo(
    () => guideRequiredItems(type, state.config, sensorType, sensorIngestionMode, tr, guideProjectEntryPoint),
    [guideProjectEntryPoint, sensorIngestionMode, sensorType, state.config, tr, type],
  );
  const guideMissingItems = guideItems.filter((item) => !item.complete);
  const guideProgressPercent = guideItems.length
    ? Math.round(((guideItems.length - guideMissingItems.length) / guideItems.length) * 100)
    : 100;
  const guide = guideCopy(type, nodeTypeLabel, sensorType, tr);
  const sensorInterval = splitSensorInterval(state.config.poke_interval_seconds);
  const sensorRecurrenceMode = String(state.config.recurrence_mode ?? "interval") === "once" ? "once" : "interval";
  const harborOperation = String(state.config.operation ?? "migrate_to_cdp");
  const harborOperationMeta =
    HARBOR_OPERATIONS.find((item) => item.value === harborOperation) ?? HARBOR_OPERATIONS[0];
  const harborNeedsTarget = harborOperation === "migrate_to_cdp" || harborOperation === "migrate_to_onprem";
  const harborIsDownload = harborOperation === "download_onprem" || harborOperation === "download_cdp";
  const harborNeedsProcessZone = true;
  const harborNeedsPassword = harborOperation !== "download_cdp";
  const harborSourceEnv =
    harborOperation === "migrate_to_cdp" || harborOperation === "download_onprem" ? "OnPremise" : "CDP";
  const harborTargetEnv = harborOperation === "migrate_to_cdp" ? "CDP" : "OnPremise";
  const harborPartitionMode = String(state.config.partition_mode ?? "none");
  const parameterKeys = useMemo(
    () => Object.keys(workflowParameters).sort((a, b) => a.localeCompare(b)),
    [workflowParameters],
  );
  const contextualParameterKeys = useMemo(
    () => sensorOutputParameters.map((parameter) => parameter.key),
    [sensorOutputParameters],
  );
  const definedParameterKeys = useMemo(
    () => new Set([...parameterKeys, ...contextualParameterKeys]),
    [contextualParameterKeys, parameterKeys],
  );
  const usedParameterKeys = useMemo(
    () => collectParameterReferences(state.config),
    [state.config],
  );
  const retrySummary = useMemo(() => {
    if (!state.max_retries) return tr("sin reintentos", "no retries");
    const retryLabel =
      language === "en"
        ? state.max_retries === 1 ? "retry" : "retries"
        : "reintento(s)";
    const parts = [`${state.max_retries} ${retryLabel}`];
    if (state.retry_delay_seconds) parts.push(`${state.retry_delay_seconds}s delay`);
    if (state.retry_backoff_multiplier > 1) parts.push(`backoff ${state.retry_backoff_multiplier}x`);
    return parts.join(" · ");
  }, [language, state.max_retries, state.retry_backoff_multiplier, state.retry_delay_seconds, tr]);
  const setProjectField = <K extends keyof InlineProjectForm>(
    key: K,
    value: InlineProjectForm[K],
  ) => setNewProject((p) => ({ ...p, [key]: value }));

  const validateNewProject = () => {
    if (newProject.source === "local" && !newProject.local_path.trim()) {
      return tr("La ruta local es obligatoria", "Local path is required");
    }
    if (newProject.source === "azure_devops" && !newProject.repo_url.trim()) {
      return tr("La URL del repositorio es obligatoria", "Repository URL is required");
    }
    if (!inferProjectName(newProject.source, newProject.local_path, newProject.repo_url)) {
      return tr(
        "No se pudo inferir el nombre desde el proyecto seleccionado.",
        "The name could not be inferred from the selected project.",
      );
    }
    if (state.config.execution_mode !== "file" && !newProject.entry_point.trim()) {
      return tr("El punto de entrada es obligatorio en este modo.", "An entry point is required in this mode.");
    }
    if (state.config.execution_mode === "file" && !String(state.config.main_file ?? "").trim()) {
      return tr("Selecciona el archivo principal .py.", "Choose the main .py file.");
    }
    return null;
  };


  const renderEtlDatasetSelect = (
    label: string,
    pathKey: string,
    nodeKey: string,
    emptyLabel = tr("Conecta un nodo ETL anterior", "Connect a previous ETL node"),
    defaultIndex = 0,
  ) => {
    const selectedNodeId = String(state.config[nodeKey] ?? etlNodeIdFromPath(state.config[pathKey]) ?? "");
    const selectedNodeIsAvailable = Boolean(
      selectedNodeId && etlInputOptions.some((option) => option.nodeId === selectedNodeId),
    );
    const defaultNodeId = etlInputOptions[defaultIndex]?.nodeId || etlInputOptions[0]?.nodeId || "";
    const effectiveNodeId = selectedNodeIsAvailable ? selectedNodeId : "";
    const selectedOption = etlInputOptions.find((option) => option.nodeId === effectiveNodeId);
    const hasStaleSelection = Boolean(selectedNodeId && !selectedNodeIsAvailable);
    return (
      <div>
        <label className="label">{label}</label>
        <select
          className="input mt-1"
          value={effectiveNodeId}
          onChange={(event) => setEtlDatasetCfg(pathKey, event.target.value, nodeKey)}
          disabled={etlInputOptions.length === 0}
        >
          {etlInputOptions.length === 0 ? (
            <option value="">{emptyLabel}</option>
          ) : (
            <>
              <option value="">
                {hasStaleSelection
                  ? tr("Referencia no disponible", "Unavailable reference")
                  : defaultNodeId
                    ? tr("Selecciona dataset", "Select dataset")
                    : emptyLabel}
              </option>
              {etlInputOptions.map((option) => (
                <option key={option.nodeId} value={option.nodeId}>
                  {option.label}
                </option>
              ))}
            </>
          )}
        </select>
        {hasStaleSelection && (
          <div className="helper text-danger-600 dark:text-danger-300">
            {tr(
              "La referencia guardada ya no existe en los upstream conectados. Selecciona un dataset válido.",
              "The saved reference no longer exists among connected upstream nodes. Select a valid dataset.",
            )}
          </div>
        )}
        {etlInputOptions.length === 0 && (
          <div className="helper">
            {tr(
              "Arrastra una conexión desde el nodo que produce el dataset.",
              "Drag a connection from the node that produces the dataset.",
            )}
          </div>
        )}
        {selectedOption?.schema?.columns?.length ? (
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-ink-muted">
            <span className="rounded border border-line bg-bg-input px-1.5 py-0.5 font-semibold">
              {selectedOption.schema.columns.length} {tr("cols", "cols")}
            </span>
            {selectedOption.schema.columns.slice(0, 4).map((column) => (
              <span key={column} className="max-w-[120px] truncate rounded border border-line bg-bg-input px-1.5 py-0.5 font-mono">
                {column}
              </span>
            ))}
            {selectedOption.schema.columns.length > 4 && (
              <span className="rounded border border-line bg-bg-input px-1.5 py-0.5">
                +{selectedOption.schema.columns.length - 4}
              </span>
            )}
          </div>
        ) : null}
      </div>
    );
  };

  const renderColumnControl = (
    value: string,
    onChange: (value: string) => void,
    placeholder: string,
    columns = availableColumns,
    forceSelect = false,
  ) => {
    const normalizedValue = value && columns.includes(value) ? value : "";
    return columns.length || forceSelect ? (
      <select className="input" value={normalizedValue} onChange={(event) => onChange(event.target.value)}>
        <option value="">{placeholder}</option>
        {columns.map((column) => (
          <option key={column} value={column}>
            {column}
          </option>
        ))}
      </select>
    ) : (
      <input
        className="input-mono"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
      />
    );
  };

  const renderInputSchemaSummary = () => {
    return (
      <EtlInputSchemaSummary
        availableColumns={availableColumns}
        availableSchema={availableSchema}
        selectedOption={selectedSingleInputOption}
        tr={tr}
      />
    );
  };

  const renderEtlLineage = () => {
    if (!isEtlNode(type)) return null;
    return (
      <EtlLineagePanel
        config={state.config}
        etlInputOptions={etlInputOptions}
        selectedSingleInputOption={selectedSingleInputOption}
        selectedUnionDatasetOptions={selectedUnionDatasetOptions}
        tr={tr}
        type={type}
      />
    );
  };

  const renderColumnQuickPicks = (key: string, selected: unknown) => {
    if (!availableColumns.length) return null;
    const selectedSet = new Set(Array.isArray(selected) ? selected.map((item) => String(item)) : []);
    return (
      <div className="mt-2 flex flex-wrap gap-1.5">
        {availableColumns.map((column) => {
          const active = selectedSet.has(column);
          return (
            <button
              key={column}
              type="button"
              className={
                "rounded-full border px-2 py-1 text-xs font-semibold transition " +
                (active
                  ? "border-brand-400 bg-brand-500/15 text-brand-700 dark:text-brand-200"
                  : "border-line bg-bg-input text-ink-muted hover:text-ink-primary")
              }
              onClick={() => {
                const next = new Set(selectedSet);
                if (next.has(column)) next.delete(column);
                else next.add(column);
                setEtlCfg(key, [...next]);
              }}
            >
              {column}
            </button>
          );
        })}
      </div>
    );
  };

  const renderColumnChecklist = ({
    columns,
    selected,
    onChange,
    schema = availableSchema,
    emptyMessage = tr("No hay columnas detectadas todavía.", "No detected columns yet."),
  }: {
    columns: string[];
    selected: string[];
    onChange: (next: string[]) => void;
    schema?: Record<string, string>;
    emptyMessage?: string;
  }) => {
    return (
      <EtlColumnChecklist
        columns={columns}
        emptyMessage={emptyMessage}
        onChange={onChange}
        schema={schema}
        selected={selected}
      />
    );
  };

  const renderEtlNodeGuide = () => {
    return <EtlNodeGuidePanel language={language} tr={tr} type={type} />;
  };

  const waitConfigurationError = type === "wait" && !isValidWaitSeconds(state.config.seconds ?? 0)
    ? tr("Ingresa una duración válida de 0 o más.", "Enter a valid duration of 0 or more.")
    : undefined;
  const applyDevelopmentPlan = (patch: Record<string, unknown>) => {
    onSave(normalizeNodeStateForSave({ ...state, config: { ...state.config, ...patch } }, type));
  };

  const handleSave = async () => {
    if (waitConfigurationError) return;
    if (type === "python_script") {
      const nextItems = await saveDirtyPythonScriptFiles();
      if (!nextItems) return;
      const nextState = {
        ...state,
        config: pythonScriptConfigWithItems(state.config, nextItems),
      };
      setState(nextState);
      onSave(normalizeNodeStateForSave(nextState, type));
      return;
    }
    if (type === "run_cdp_job") {
      const nextState = {
        ...state,
        config: {
          ...state.config,
          job_script_path: cdpJob.cmlJobScriptPath,
          job_script_content: cdpJob.cmlScriptContent,
        },
      };
      if (cdpJob.canLoadCmlScript) {
        try {
          await cdpJob.saveCmlScript.mutateAsync();
        } catch {
          return;
        }
      }
      onSave(normalizeNodeStateForSave(nextState, type));
      return;
    }
    if (type === "sparky") {
      onSave(normalizeNodeStateForSave(state, type));
      return;
    }
    if (isEtlNode(type)) {
      const config = { ...state.config };
      const normalizeSelectedDataset = (pathKey: string, nodeKey: string) => {
        if (config[pathKey]) return;
        const nodeId = String(config[nodeKey] ?? "").trim();
        if (!nodeId || !etlInputOptions.some((option) => option.nodeId === nodeId)) return;
        config[nodeKey] = nodeId;
        config[pathKey] = etlOutputToken(nodeId);
      };
      if (singleInputPathKey) normalizeSelectedDataset(singleInputPathKey, "input_node_key");
      if (type === "etl_join" || type === "etl_dataset_comparison") {
        normalizeSelectedDataset("left_path", "left_node_key");
        normalizeSelectedDataset("right_path", "right_node_key");
      }
      if (type === "etl_cast_types") {
        config.types = completeEntriesToMapping(
          mappingEntries(config.types).map((row) => ({
            ...row,
            right: row.right || (row.left ? suggestedCastType(row.left, availableSchema[row.left] ?? "") : ""),
          })),
        );
      }
    onSave(normalizeNodeStateForSave({ ...state, config: normalizeEtlConfigForSave(type, config, availableColumns) }, type));
      return;
    }
    if (type !== "python_project" || !showCreateProject) {
      onSave(normalizeNodeStateForSave(state, type));
      return;
    }

    setCreateProjectError(null);
    const validationError = validateNewProject();
    if (validationError) {
      setCreateProjectError(validationError);
      return;
    }

    try {
      const created = await createProject.mutateAsync(newProject);
      const nextState = {
        ...state,
        config: { ...state.config, project_id: created.id },
      };
      setState(nextState);
      setShowCreateProject(false);
      onSave(clearRemovedNodePolicy(nextState));
    } catch (err) {
      setCreateProjectError(
        projectErrorMessage(err, tr("No se pudo crear el proyecto", "Could not create the project")),
      );
    }
  };

  useEffect(() => {
    const root = nodeConfigRootRef.current;
    if (!open || !root || !initialField) return;
    if (focusConfigurationField(root, initialField)) return;
    // A node's lazy form may still be loading when its deep link opens the drawer.
    const observer = new MutationObserver(() => {
      if (focusConfigurationField(root, initialField)) observer.disconnect();
    });
    observer.observe(root, { childList: true, subtree: true });
    const timeout = window.setTimeout(() => observer.disconnect(), 3000);
    return () => {
      window.clearTimeout(timeout);
      observer.disconnect();
    };
  }, [open, initialField, nodeKey]);

  if (!open) return null;

  const drawerPlacementClass = "inset-y-0 right-0";
  const etlNodeConfigContext: EtlNodeConfigContext = {
    ADD_COLUMN_MODES,
    AGGREGATION_OPTIONS,
    AlertTriangle,
    ArrowDown,
    ArrowRight,
    ArrowUp,
    BACKTESTING_DEFAULT_METRIC_KEYS,
    BACKTESTING_ENGINE_OPTIONS,
    BACKTESTING_METRICS,
    BarChart3,
    CalendarDays,
    CheckCircle2,
    CheckSquare,
    DATASET_COMPARISON_TOGGLES,
    DATA_TYPE_OPTIONS,
    Download,
    FILTER_OPERATOR_OPTIONS,
    FileCode2,
    FolderOpen,
    GitBranch,
    JOIN_HOW_OPTIONS,
    KEEP_DUPLICATE_OPTIONS,
    KeyRound,
    ListTree,
    MODEL_SCORING_EXTENSIONS,
    MODEL_SCORING_FORMATS,
    ModelScoringDiagnosticPanel,
    Plus,
    RefreshCw,
    ShieldAlert,
    ShieldCheck,
    Square,
    UNION_HOW_OPTIONS,
    UNION_MAX_INPUT_ROWS,
    X,
    activeBacktestingEngine,
    activeBacktestingMetricKeys,
    activeBacktestingMetricSet,
    addScoringFeature,
    aggregationWarning,
    applyJoinKeyRows,
    applySortRows,
    availableColumns,
    availableSchema,
    backtestingColumnOptions,
    backtestingPeriodColumn,
    backtestingRequiredColumnsReady,
    backtestingSegmentColumns,
    backtestingSegmentSlots,
    backtestingThresholdDraft,
    backtestingThresholdValue,
    backtestingUsesExplicitPrediction,
    backtestingVisiblePeriodColumn,
    backtestingVisibleYPredColumn,
    backtestingVisibleYProbaColumn,
    backtestingVisibleYTrueColumn,
    backtestingWarnings,
    backtestingYPredColumn,
    backtestingYProbaColumn,
    backtestingYTrueColumn,
    castDraftColumn,
    castDraftType,
    cleanFilterRows,
    columnsForDataset,
    commitBacktestingThresholdDraft,
    compatibleDtypes,
    csvList,
    entriesToMapping,
    etlInputOptions,
    etlNodeIdFromPath,
    etlOutputToken,
    filterRows,
    inferOutputExtension,
    joinKeyRows,
    mappingEntries,
    modelScoringDiagnostic,
    moveListItem,
    moveScoringFeature,
    parseCsvList,
    patchAggregationRow,
    pickEtlFile,
    pickEtlSaveFile,
    projectErrorMessage,
    renameDraftColumn,
    renameDraftName,
    renderColumnChecklist,
    renderColumnControl,
    renderEtlDatasetSelect,
    renderEtlNodeGuide,
    renderInputSchemaSummary,
    schemaForDataset,
    scoringArtifactSklearnVersion,
    scoringBucketColumn,
    scoringDiagnostic,
    scoringFeatures,
    scoringPredictionColumn,
    scoringProbaColumn,
    scoringRuntimeSklearnVersion,
    scoringSklearnPolicy,
    scoringUsesManualFeatures,
    scriptPickError,
    selectedSingleInputOption,
    selectedUnionDatasetOptions,
    setBacktestingEmptySegmentRows,
    setBacktestingMetricEnabled,
    setBacktestingThresholdValue,
    setCastDraftColumn,
    setCastDraftType,
    setEtlCfg,
    setEtlCfgMany,
    setRenameDraftColumn,
    setRenameDraftName,
    sortRows,
    state,
    suggestComparableColumnRows,
    suggestJoinKeyRows,
    suggestedCastMapping,
    suggestedCastType,
    suggestedGroupAggregations,
    toggleListItem,
    tr,
    type,
    unionInputRows,
    unionMatrix,
    updateBacktestingThresholdDraft,
    updateScoringFeature,
    workflowId,
  };

	  return (
	    <NodeDependencyContext.Provider value={{
      connections: connections.isError ? undefined : connections.data,
      secrets: secrets.isError ? undefined : secrets.data,
      variables: globalVariables.isError ? undefined : globalVariables.data,
      parameterKeys: definedParameterKeys,
    }}>
    <div
      ref={nodeConfigRootRef}
	      className={
	        "fixed z-50 flex w-full max-w-[calc(100vw-16px)] flex-col border-l border-line bg-bg-panel shadow-modal node-config-drawer " +
        drawerPlacementClass
      }
      style={{ width: `min(100vw, ${Math.round(drawerWidth)}px)` }}
    >
      <button
        type="button"
        className="absolute inset-y-0 left-0 z-20 hidden w-3 -translate-x-1/2 cursor-col-resize items-center justify-center border-0 bg-transparent text-ink-muted transition hover:text-ink-primary sm:flex"
        onPointerDown={startDrawerResize}
        aria-label={tr("Ajustar ancho del inspector", "Resize inspector")}
        title={tr("Ajustar ancho", "Resize width")}
      >
        <span className="flex h-16 w-2 items-center justify-center rounded-full border border-line bg-bg-panel/95 shadow-sm">
          <GripVertical className="h-4 w-4" />
        </span>
      </button>
      <div className="flex items-center justify-between border-b border-line bg-bg-panel/95 px-5 py-4">
        <div className="min-w-0">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
            {tr("Inspector", "Inspector")}
          </div>
          <div className="mt-0.5 truncate text-[15px] font-semibold tracking-tight text-ink-primary">
            {state.name || tr("Configurar nodo", "Configure node")}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-ink-muted">
            <span className="font-medium text-ink-secondary">{nodeTypeLabel}</span>
            {isEtlNode(type) && <span>· ETL · {tr("Datos locales", "Local data")}</span>}
          </div>
        </div>
        <button
          type="button"
          className="rounded-md p-2 text-ink-secondary transition-colors hover:bg-bg-hover hover:text-ink-primary"
          onClick={onClose}
          aria-label={tr("Cerrar", "Close")}
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto bg-bg-base/20 px-5 py-4">
        <div className="space-y-4">
          {type !== "data_quality_lz" && <NodeConfigGuidePanel
            expanded={guideExpanded}
            guide={guide}
            items={guideItems}
            missingItems={guideMissingItems}
            progressPercent={guideProgressPercent}
            tr={tr}
            onExpandedChange={setGuideExpanded}
          />}
          {!pythonScriptIsFullscreen && type !== "data_quality_lz" && <div className="grid grid-cols-3 gap-2 rounded-xl border border-line bg-bg-panel p-3 text-xs" aria-label={tr("Resumen del nodo", "Node summary")}>
            <div className="min-w-0"><span className="label">{tr("Entrada", "Input")}</span><p className="truncate" title={selectedSingleInputOption?.label}>{type === "mimic" && state.config.development_revision === 2 ? tr("Archivos o publicaciones", "Files or publications") : type === "mimic" || type === "paradox" || type === "nexo" ? tr("Publicación de Dagflow", "Dagflow publication") : selectedSingleInputOption?.label || (etlInputOptions.length ? tr("Datasets del flujo", "Workflow datasets") : tr("Configuración / dependencias", "Configuration / dependencies"))}</p></div>
            <div className="min-w-0 border-l border-line pl-2"><span className="label">{tr("Operación", "Operation")}</span><p className="truncate" title={guide.purpose}>{nodeTypeLabel}</p></div>
            <div className="min-w-0 border-l border-line pl-2"><span className="label">{tr("Salida", "Output")}</span><p className="truncate" title={String(state.config.output_path || "")}>{String(state.config.output_path || "").split(/[\\/]/).pop() || (type === "send_email" ? tr("Notificación por correo", "Email notification") : isEtlNode(type) || type === "python_script" || type === "mimic" || type === "paradox" || type === "nexo" ? tr("Dataset y resultados", "Dataset and results") : tr("Estado y registros", "Status and logs"))}</p></div>
          </div>}
          {!pythonScriptIsFullscreen && (
            <>
        <div className="px-1 py-1">
          <div>
            <label className="label" htmlFor="node-config-name">{tr("Nombre", "Name")}</label>
	            <input
	              id="node-config-name"
	              className="input mt-1"
	              value={state.name}
	              onChange={(e) => setState({ ...state, name: e.target.value })}
	            />
                <details className="node-technical-details">
                  <summary>{tr("Detalles técnicos", "Technical details")}</summary>
                  <dl>
                    <dt>{tr("Tipo de nodo", "Node type")}</dt><dd>{type}</dd>
                    <dt>ID</dt><dd>{nodeDatabaseId ?? tr("pendiente", "pending")}</dd>
                    {nodeKey && <><dt>{tr("Clave", "Key")}</dt><dd>{nodeKey}</dd></>}
                  </dl>
                </details>
		          </div>
		        </div>

		        {(parameterKeys.length > 0 || contextualParameterKeys.length > 0 || usedParameterKeys.length > 0) && (
	          <div className="rounded-xl border border-brand-500/20 bg-brand-500/5 px-3 py-2">
	            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
	              <div className="flex flex-wrap items-center gap-2">
	                <span className="font-semibold text-ink-secondary">
	                  {tr("Parámetros del flujo", "Workflow parameters")}
	                </span>
	                {parameterKeys.map((key) => {
	                  const used = usedParameterKeys.includes(key);
	                  const displayValue = workflowParameterDisplayValue(workflowParameters[key]);
	                  return (
	                    <span
	                      key={key}
	                      className={
	                        "rounded-full border px-2 py-0.5 font-mono " +
	                        (used
                          ? "border-brand-400/50 bg-brand-500/15 text-brand-700 dark:text-brand-300"
	                          : "border-line bg-bg-input text-ink-muted")
	                      }
	                      title={`$${key} = ${displayValue}`}
	                    >
	                      ${key}
	                      {showParameterValues && (
	                        <span className="ml-1 text-ink-muted">= {displayValue || tr("vacio", "empty")}</span>
	                      )}
	                    </span>
	                  );
	                })}
	                {sensorOutputParameters.map((parameter) => {
	                  const used = usedParameterKeys.includes(parameter.key);
	                  const routeIsTrue = parameter.route === "true";
	                  const hasRuntimeValue = parameter.value !== undefined;
	                  const runtimeValue = hasRuntimeValue
	                    ? workflowParameterDisplayValue(parameter.value)
	                    : tr("sin ejecución disponible", "no execution available");
	                  return (
	                    <span
	                      key={parameter.key}
	                      className={
	                        "rounded-full border px-2 py-0.5 font-mono " +
	                        (used
	                          ? routeIsTrue
	                            ? "border-emerald-400/55 bg-emerald-500/15 text-emerald-700 dark:text-emerald-200"
	                            : "border-rose-400/55 bg-rose-500/15 text-rose-700 dark:text-rose-200"
	                          : "border-line bg-bg-input text-ink-muted")
	                      }
	                      title={
	                        `${parameter.label} · ${parameter.route.toUpperCase()} · ${runtimeValue}` +
	                        (parameter.executionId ? tr(` · ejecución #${parameter.executionId}`, `· execution #${parameter.executionId}`) : "")
	                      }
	                    >
	                      ${parameter.key}
	                      {showParameterValues && (
	                        <span className="ml-1 text-ink-muted">
	                          = {runtimeValue}
	                        </span>
	                      )}
	                    </span>
	                  );
	                })}
	              </div>
	              <button
	                type="button"
	                className="rounded-md border border-line bg-bg-input px-2 py-1 text-[11px] font-semibold text-ink-secondary transition hover:bg-bg-hover hover:text-ink-primary"
	                onClick={() => setShowParameterValues((current) => !current)}
	              >
	                {showParameterValues ? tr("Ocultar valores", "Hide values") : tr("Ver valores", "Show values")}
	              </button>
	            </div>
	            {usedParameterKeys.some((key) => !definedParameterKeys.has(key)) && (
              <div className="mt-2 text-xs text-amber-300">
                {tr("Referencia sin definir:", "Undefined reference:")}{" "}
                {usedParameterKeys
	                  .filter((key) => !definedParameterKeys.has(key))
                  .map((key) => (
                    <span key={key} className="font-mono">${key} </span>
                  ))}
              </div>
            )}
	          </div>
	        )}
        {usedVariableKeys.length > 0 && (
          <div
            className={
              "rounded-xl border px-3 py-2 " +
              (missingVariableKeys.length > 0
                ? "border-amber-500/30 bg-amber-500/10"
                : "border-sky-500/25 bg-sky-500/10")
            }
          >
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-semibold text-ink-secondary">
                {tr("Variables Dagflow", "Dagflow variables")}
              </span>
              {usedVariableKeys.map((key) => {
                const isActive = activeVariableKeys.has(key);
                const isPending = !variablesLoaded;
                return (
                  <span
                    key={key}
                    className={
                      "rounded-full border px-2 py-0.5 font-mono " +
                      (isPending
                        ? "border-line bg-bg-input text-ink-muted"
                        : isActive
                          ? "border-sky-400/45 bg-sky-500/15 text-sky-700 dark:text-sky-200"
                          : "border-amber-400/45 bg-amber-500/15 text-amber-700 dark:text-amber-200")
                    }
                    title={
                      isPending
                        ? tr("Validando variable...", "Checking variable...")
                        : isActive
                          ? tr("Variable activa", "Active variable")
                          : tr("No existe o está inactiva", "Missing or inactive")
                    }
                  >
                    ***{key}
                  </span>
                );
              })}
            </div>
            {missingVariableKeys.length > 0 && (
              <div className="mt-2 text-xs text-amber-700 dark:text-amber-200">
                {tr("Crea o activa estas variables antes de ejecutar el flujo.", "Create or activate these variables before running the workflow.")}
              </div>
            )}
          </div>
        )}
        {usedLoopVariableKeys.length > 0 && (
          <div className="rounded-xl border border-fuchsia-500/25 bg-fuchsia-500/10 px-3 py-2">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-semibold text-ink-secondary">
                {tr("Variables de loop", "Loop variables")}
              </span>
              {usedLoopVariableKeys.map((key) => (
                <span
                  key={key}
                  className="rounded-full border border-fuchsia-400/45 bg-fuchsia-500/15 px-2 py-0.5 font-mono text-fuchsia-700 dark:text-fuchsia-200"
                  title={
                    key.includes("_")
                      ? tr("Alias compatible. Se recomienda usar ***loop.item, ***loop.index o ***loop.total.", "Compatibility alias. Prefer ***loop.item, ***loop.index, or ***loop.total.")
                      : tr("Variable creada automáticamente por Loop Start.", "Variable automatically created by Loop Start.")
                  }
                >
                  ***{key}
                </span>
              ))}
            </div>
            <div className="mt-2 text-xs text-fuchsia-700 dark:text-fuchsia-200">
              {tr(
                "Estas no vienen de la sección Variables; Dagflow las inyecta durante cada iteración.",
                "These do not come from Variables; Dagflow injects them during each iteration.",
              )}
            </div>
          </div>
        )}
	            </>
	          )}

        <Suspense
          fallback={
            <div className="flex min-h-[220px] items-center justify-center rounded-xl border border-line bg-bg-hover/25">
              <div className="flex items-center gap-3 text-sm font-semibold text-ink-secondary">
                <Loader2 className="h-4 w-4 animate-spin text-brand-500" />
                {tr("Cargando configuración del nodo...", "Loading node configuration...")}
              </div>
            </div>
          }
        >
        <NexoHost type={type} workflowId={workflowId} nodeKey={nodeKey} config={state.config} onChange={setCfgMany}
          applyPlan={type === "nexo" && !internalNode
            ? id => applyDevelopmentPlan({ nexo_plan_id: id })
            : undefined}
          prepareInput={onPrepareNexoInput}
          persistConnections={onPersistNexoConnections}
          inputs={etlInputOptions} access={developmentAccess} hidden={pythonScriptIsFullscreen}>
        {isEtlNode(type) && <EtlNodeConfig ctx={etlNodeConfigContext} />}

        {type === "python_project" && (
          <PythonProjectConfig
            state={state}
            projects={projects.data ?? []}
            activeSecrets={activeSecrets}
            showCreateProject={showCreateProject}
            createProjectError={createProjectError}
            newProject={newProject}
            setCfg={setCfg}
            setCfgMany={setCfgMany}
            setShowCreateProject={setShowCreateProject}
            setCreateProjectError={setCreateProjectError}
            setProjectField={setProjectField}
            setNewProject={setNewProject}
            normalizeExecutionEntryPoint={normalizeExecutionEntryPoint}
            tr={tr}
          />
        )}

        {type === "run_cdp_job" && (
          <CdpJobConfig
            state={state}
            activeSecrets={activeSecrets}
            isLegacyCml={cdpJob.isLegacyCml}
            cmlHost={cdpJob.cmlHost}
            cmlApiKeySecretId={cdpJob.cmlApiKeySecretId}
            selectedCmlProjectId={cdpJob.selectedCmlProjectId}
            selectedCmlProjectName={cdpJob.selectedCmlProjectName}
            cmlJobScriptPath={cdpJob.cmlJobScriptPath}
            canLoadCmlScript={cdpJob.canLoadCmlScript}
            cmlProjects={cdpJob.cmlProjects}
            cmlJobs={cdpJob.cmlJobs}
            cmlScriptLoadedPath={cdpJob.cmlScriptLoadedPath}
            cmlScriptContent={cdpJob.cmlScriptContent}
            cmlScriptError={cdpJob.cmlScriptError}
            cmlScriptSaved={cdpJob.cmlScriptSaved}
            loadCmlScript={cdpJob.loadCmlScript}
            clearCmlJobWith={cdpJob.clearCmlJobWith}
            selectCmlProject={cdpJob.selectCmlProject}
            selectCmlJob={cdpJob.selectCmlJob}
            setLegacyJobUrl={cdpJob.setLegacyJobUrl}
            setCfg={setCfg}
            setCfgMany={setCfgMany}
            setCmlScriptContent={cdpJob.setCmlScriptContent}
            setCmlScriptLoadedPath={cdpJob.setCmlScriptLoadedPath}
            setCmlScriptError={cdpJob.setCmlScriptError}
            setCmlScriptSaved={cdpJob.setCmlScriptSaved}
            tr={tr}
          />
        )}

        {(type === "python_project" || type === "run_cdp_job") && (
          <OutputTablesConfig value={state.config.output_tables} connections={impalaConnections}
            detached={type === "run_cdp_job" && state.config.wait_for_completion === false}
            onChange={outputs => setCfg("output_tables", outputs)}
            waitForJob={() => setCfg("wait_for_completion", true)} />
        )}

        {type === "sparky" && (
          <SparkyConfig
            config={state.config}
            impalaConnections={impalaConnections}
            activeSecrets={activeSecrets}
            setCfg={setCfg}
            renderEtlDatasetSelect={renderEtlDatasetSelect}
            renderInputSchemaSummary={renderInputSchemaSummary}
            tr={tr}
          />
        )}

        {type === "harbor" && (
          <HarborConfig
            state={state}
            impalaConnections={impalaConnections}
            activeSecrets={activeSecrets}
            setCfg={setCfg}
            tr={tr}
          />
        )}

        {type === "atlas_generator_yaml" && (
          <AtlasConfig
            key={`${workflowId}:${nodeKey}`}
            sessionKey={`${workflowId}:${nodeKey}`}
            config={state.config}
            setCfg={setCfg}
            workflowParameters={workflowParameters}
            tr={tr}
          />
        )}

        {type === "sub_workflow" && (
          <>
            <div>
              <label className="label">{tr("Workflow a ejecutar", "Workflow to run")}</label>
              <select
                className="input mt-1"
                value={(state.config.workflow_id as number | null) ?? ""}
                onChange={(e) =>
                  setCfg("workflow_id", e.target.value ? Number(e.target.value) : null)
                }
              >
                <option value="">{tr("— Selecciona un workflow —", "— Select a workflow —")}</option>
                {(workflows.data ?? [])
                  .filter((wf) => wf.id !== workflowId)
                  .map((wf) => (
                    <option key={wf.id} value={wf.id}>
                      {wf.name}
                    </option>
                  ))}
              </select>
              {(workflows.data ?? []).filter((wf) => wf.id !== workflowId).length === 0 && (
                <div className="helper">
                  {tr("No hay otros workflows disponibles para usar como sub-workflow.", "No other workflows are available to use as a sub-workflow.")}
                </div>
              )}
            </div>
            <label className="flex items-center gap-2 text-sm text-ink-primary">
              <input
                type="checkbox"
                checked={state.config.wait_for_completion !== false}
                onChange={(e) => setCfg("wait_for_completion", e.target.checked)}
              />
              {tr("Esperar a que el sub-workflow termine", "Wait until the sub-workflow finishes")}
            </label>
          </>
        )}

        {type === "semantic" && (
          <Suspense fallback={null}><SemanticNodeConfig config={state.config} onChange={setCfgMany}
            applyPlan={applyDevelopmentPlan} /></Suspense>
        )}

        {type === "paradox" && (
          <Suspense fallback={<p role="status">{tr("Cargando Paradox…", "Loading Paradox…")}</p>}>
            <ParadoxNodeConfig key={`${workflowId}:${nodeKey}`} workflowId={workflowId} config={state.config} onChange={setCfgMany}
              applyPlan={applyDevelopmentPlan} />
          </Suspense>
        )}

        {type === "mimic" && (
          <Suspense fallback={null}><MimicNodeConfig config={state.config} onChange={setCfgMany}
            applyPlan={applyDevelopmentPlan} /></Suspense>
        )}

        {type === "python_script" && (
          <PythonScriptConfig
            state={state}
            tr={tr}
            workflowParameters={workflowParameters}
            etlInputOptions={etlInputOptions}
            setCfg={setCfg}
            pythonScriptItems={pythonScriptItems}
            dirtyPythonScriptCount={dirtyPythonScriptCount}
            scriptPickError={scriptPickError}
            pythonScriptEditors={pythonScriptEditors}
            activePythonScript={activePythonScript}
            activePythonScriptEditor={activePythonScriptEditor}
            activePythonScriptDirty={activePythonScriptDirty}
            activePythonScriptNeedsFirstSave={activePythonScriptNeedsFirstSave}
            pythonScriptPane={pythonScriptPane}
            pythonScriptFullscreen={pythonScriptFullscreen}
            setPythonScriptPane={setPythonScriptPane}
            setPythonScriptSplitView={setPythonScriptSplitView}
            setActivePythonScriptId={setActivePythonScriptId}
            updatePythonScriptItem={updatePythonScriptItem}
            patchPythonScriptEditor={patchPythonScriptEditor}
            movePythonScriptItem={movePythonScriptItem}
            removePythonScriptItem={removePythonScriptItem}
            addPythonScriptDraft={addPythonScriptDraft}
            pickPythonScript={pickPythonScript}
            loadPythonScriptFile={loadPythonScriptFile}
            renderPythonPackagesPanel={renderPythonPackagesPanel}
            renderPythonTerminalPanel={renderPythonTerminalPanel}
            pythonEditorHeaderActions={pythonEditorHeaderActions}
            pythonScriptFileName={pythonScriptFileName}
          />
        )}
        </NexoHost>
        </Suspense>

        <Suspense
          fallback={
            <div className="flex min-h-[180px] items-center justify-center rounded-xl border border-line bg-bg-hover/25">
              <div className="flex items-center gap-3 text-sm font-semibold text-ink-secondary">
                <Loader2 className="h-4 w-4 animate-spin text-brand-500" />
                {tr("Cargando configuración del nodo...", "Loading node configuration...")}
              </div>
            </div>
          }
        >
        {type === "shell_command" && (
          <ShellCommandConfig config={state.config} setCfg={setCfg} tr={tr} />
        )}

        {type === "wait" && (
          <WaitNodeConfig
            key={`${workflowId}:${nodeKey}`}
            config={state.config}
            tr={tr}
            onConfigChange={setCfg}
          />
        )}

        {type === "loop_start" && (
          <LoopStartConfig
            state={state}
            setState={setState}
            setCfg={setCfg}
            loopMode={loopMode}
            selectedLoopInputOption={selectedLoopInputOption}
            etlInputOptions={etlInputOptions}
            loopAvailableColumns={loopAvailableColumns}
            loopInputColumnsFetching={loopInputColumns.isFetching}
            tr={tr}
          />
        )}

        {type === "loop_end" && <LoopEndConfig tr={tr} executionId={runtimeExecutionId} nodeKey={nodeKey} onPreview={onPreviewLoopEnd} />}

        {type === "sensor" && (
          <SensorConfig
            state={state}
            setState={setState}
            setCfg={setCfg}
            sensorType={sensorType}
            sensorRecurrenceMode={sensorRecurrenceMode}
            sensorIngestionMode={sensorIngestionMode}
            sensorInterval={sensorInterval}
            impalaConnections={impalaConnections}
            workflowId={workflowId}
            nodeKey={nodeKey}
            internalNode={internalNode}
            tr={tr}
          />
        )}

        {type === "sensor_control" && (
          <SensorControlConfig
            config={state.config}
            targetOptions={sensorControlTargetOptions}
            setCfg={setCfg}
            tr={tr}
          />
        )}

        {type === "branch" && (
          <BranchConfig expression={String(state.config.expression ?? "")} setCfg={setCfg} tr={tr} />
        )}

        {type === "flow_control" && (
          <FlowControlConfig config={state.config} setCfg={setCfg} tr={tr} />
        )}

        {type === "human_approval" && (
          <HumanApprovalConfig
            config={state.config}
            setCfg={setCfg}
            tr={tr}
            executionId={runtimeExecutionId}
            nodeKey={nodeKey}
          />
        )}

        {type === "send_email" && (
          <SendEmailConfig
            config={sendEmail.config}
            messageConfig={state.config}
            outlookConnections={(connections.data ?? []).filter((connection) => connection.provider === "microsoft_outlook" && connection.is_active)}
            canResolveDefaultConnection={canResolveOwnerResources && connections.isSuccess}
            activeOutcome={sendEmail.activeOutcome}
            onSelectOutcome={sendEmail.setActiveOutcome}
            onMessageModeChange={sendEmail.setMessageMode}
            onOutcomeEnabledChange={sendEmail.setOutcomeEnabled}
            onRecipientSharingChange={sendEmail.setRecipientSharing}
            attachmentNodeKeys={sendEmail.attachmentNodeKeys}
            flowAttachmentOptions={sendEmail.flowAttachmentOptions}
            selectedAttachmentOptions={sendEmail.selectedAttachmentOptions}
            effectiveAttachmentCount={sendEmail.effectiveAttachmentCount}
            attachmentTotalBytes={sendEmail.attachmentTotalBytes}
            attachmentLimitBytes={sendEmail.attachmentLimitBytes}
            attachmentHasUnknownSize={sendEmail.attachmentHasUnknownSize}
            attachmentLimitExceeded={sendEmail.attachmentLimitExceeded}
            attachmentNearLimit={sendEmail.attachmentNearLimit}
            externalAttachmentBlocked={sendEmail.externalAttachmentBlocked}
            attachmentUnsafeRecipients={sendEmail.attachmentUnsafeRecipients}
            attachmentPreviewError={sendEmail.attachmentPreviewError}
            localAttachmentError={sendEmail.localAttachmentError}
            localAttachmentPaths={sendEmail.localAttachmentPaths}
            pickingLocalAttachment={sendEmail.pickLocalAttachment.isPending}
            previewingAttachmentPath={sendEmail.previewingAttachmentPath}
            setCfg={sendEmail.setCfg}
            onOpenBodyPreview={sendEmail.openBodyPreview}
            onPickLocalAttachment={() => sendEmail.pickLocalAttachment.mutate()}
            onRemoveLocalAttachment={sendEmail.removeLocalAttachment}
            previewAttachmentHtml={sendEmail.previewAttachmentHtml}
            tr={tr}
          />
        )}

        {type === "query_lz" && (
          <QueryLzConfig
            key={`${workflowId}:${nodeKey}`}
            state={state}
            setCfg={setCfg}
            tr={tr}
            impalaConnections={impalaConnections}
            {...queryLzController}
          />
        )}

        {type === "table_ingestion_stats" && (
          <TableIngestionStatsConfig
            config={state.config}
            setCfg={setCfg}
            impalaConnections={impalaConnections}
            tr={tr}
          />
        )}

        {type === "data_quality_lz" && (
          <DataQualityLzConfig key={`${workflowId}:${nodeKey}`} config={state.config} setCfg={setCfg} impalaConnections={impalaConnections} tr={tr} />
        )}

        {type === "http_request" && (
          <HttpRequestConfig config={state.config} setCfg={setCfg} tr={tr} />
        )}
        </Suspense>

        {!pythonScriptIsFullscreen && type !== "data_quality_lz" && ((singleInputPathKey && isEtlNode(type)) || type === "etl_join" || type === "etl_dataset_comparison" || type === "etl_union" || type === "python_script") && <InputContractConfig
          value={state.config.input_contract} onChange={(value) => setCfg("input_contract", value)} columns={availableColumns} tr={tr}
          slots={type === "etl_join" || type === "etl_dataset_comparison" ? [{ key: "left", label: tr("Entrada izquierda", "Left input") }, { key: "right", label: tr("Entrada derecha", "Right input") }]
            : type === "etl_union" ? [1, 2, 3].slice(0, Math.max(2, Array.isArray(state.config.input_paths) ? state.config.input_paths.length : 2)).map((index) => ({ key: `input_${index}`, label: tr(`Entrada ${index}`, `Input ${index}`) }))
            : [{ key: "input", label: tr("Dataset seleccionado", "Selected dataset") }]} />}
        <details className="rounded-xl border border-line bg-bg-panel p-3">
          <summary className="cursor-pointer text-xs font-semibold">{tr("Opciones avanzadas de ejecución", "Advanced execution options")} · {retrySummary}</summary>
        <NodeRetrySettings
          state={state}
          setState={setState}
          showRetries={showRetries}
          setShowRetries={setShowRetries}
          retrySummary={retrySummary}
          tr={tr}
        />
        </details>
      </div>
      </div>

      <NodeConfigFooter
        type={type}
        onClose={onClose}
        onDelete={onDelete}
        configurationError={waitConfigurationError}
        runConfigurationError={type === "nexo" && !state.config.nexo_plan_id
          ? tr("Revisa y aplica una propuesta para ejecutar Nexo.", "Review and apply a proposal to run Nexo.")
          : type === "data_quality_lz" ? qualityConfigErrors(state.config)[0]
          : type === "loop_start" && usesMonthlyRange(state.config) ? monthlyLoopPreview(state.config).error : undefined}
        onRunFromNode={onRunFromNode ? () => {
          if (waitConfigurationError) return;
          if (type === "data_quality_lz" && qualityConfigErrors(state.config).length) return;
          if (type === "loop_start" && usesMonthlyRange(state.config) && monthlyLoopPreview(state.config).error) return;
          if (type === "wait" || type === "data_quality_lz" || type === "loop_start" || isEtlNode(type)) {
            const runState = isEtlNode(type)
              ? { ...state, config: normalizeEtlConfigForSave(type, state.config, availableColumns) }
              : state;
            onRunFromNode({ stateOverride: normalizeNodeStateForSave(runState, type) });
          } else {
            onRunFromNode();
          }
        } : undefined}
        onRunFromNodeLabel={onRunFromNodeLabel}
        onRunFromNodeTitle={onRunFromNodeTitle}
        setDeleteConfirmOpen={setDeleteConfirmOpen}
            sendEmailAttachmentLimitExceeded={sendEmail.anyAttachmentLimitExceeded}
            sendEmailExternalAttachmentBlocked={sendEmail.anyExternalAttachmentBlocked}
        createProjectPending={createProject.isPending}
        savePythonScriptFilePending={savePythonScriptFilePending}
        loadCdpScriptPending={cdpJob.loadCmlScript.isPending}
        saveCdpScriptPending={cdpJob.saveCmlScript.isPending}
        onSave={handleSave}
        tr={tr}
      />
      <Suspense fallback={null}>
        <PythonScriptFullscreen
          open={type === "python_script" && pythonScriptFullscreen}
          tr={tr}
          workflowParameters={workflowParameters}
          pythonScriptItems={pythonScriptItems}
          activePythonScript={activePythonScript}
          activePythonScriptEditor={activePythonScriptEditor}
          activePythonScriptDirty={activePythonScriptDirty}
          activePythonScriptNeedsFirstSave={activePythonScriptNeedsFirstSave}
          pythonScriptPane={pythonScriptPane}
          pythonScriptSplitView={pythonScriptSplitView}
          scriptPickError={scriptPickError}
          setPythonScriptPane={setPythonScriptPane}
          setPythonScriptSplitView={setPythonScriptSplitView}
          setPythonScriptFullscreen={setPythonScriptFullscreen}
          setActivePythonScriptId={setActivePythonScriptId}
          updatePythonScriptItem={updatePythonScriptItem}
          patchPythonScriptEditor={patchPythonScriptEditor}
          addPythonScriptDraft={addPythonScriptDraft}
          pickPythonScript={pickPythonScript}
          renderPythonPackagesPanel={renderPythonPackagesPanel}
          renderPythonTerminalPanel={renderPythonTerminalPanel}
          pythonEditorHeaderActions={pythonEditorHeaderActions}
          pythonScriptFileName={pythonScriptFileName}
        />
      </Suspense>
      <Suspense fallback={null}>
        <SendEmailPreviewPortals
          attachmentHtmlPreview={sendEmail.attachmentHtmlPreview}
          bodyPreviewOpen={sendEmail.emailBodyPreviewOpen}
          bodyTablePreview={sendEmail.bodyTablePreview}
          config={sendEmail.config}
          onCloseAttachmentPreview={sendEmail.closeAttachmentPreview}
          onCloseBodyPreview={sendEmail.closeBodyPreview}
          tr={tr}
          workflowParameters={workflowParameters}
        />
      </Suspense>
      <ConfirmDialog
        open={deleteConfirmOpen}
        title={tr("Eliminar nodo", "Delete node")}
        description={tr(
          `Se eliminará "${state.name}". Las conexiones asociadas a este nodo también pueden requerir ajuste.`,
          `"${state.name}" will be deleted. Connections attached to this node may also need adjustment.`,
        )}
        confirmLabel={tr("Eliminar", "Delete")}
        onCancel={() => setDeleteConfirmOpen(false)}
        onConfirm={() => {
          setDeleteConfirmOpen(false);
          onDelete?.();
        }}
      />
    </div>
    </NodeDependencyContext.Provider>
  );
}
