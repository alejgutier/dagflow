import type { ComponentType, Dispatch, ReactNode, SetStateAction } from "react";
import type { LucideIcon } from "lucide-react";
import type { ModelScoringDiagnostic, NodeType } from "../../../../../lib/types";
import type { EtlNodeSchema } from "../../etlSchema";

export type EtlTransformOption = {
  value: string;
  key?: string;
  label?: string;
  labelEs: string;
  labelEn: string;
  descriptionEs?: string;
  descriptionEn?: string;
  hint?: string;
  accent?: string;
};

export type EtlComparisonToggleOption = {
  key: string;
  labelEs: string;
  labelEn: string;
};

export type EtlUnionOption = EtlTransformOption & {
  descriptionEs: string;
  descriptionEn: string;
};

export type EtlMappingEntry = {
  left: string;
  right: string;
};

export type EtlFilterRow = {
  column: string;
  op: string;
  value: unknown;
};

export type EtlSortRow = {
  column: string;
  descending: boolean;
};

export type EtlDatasetOption = {
  nodeId: string;
  label: string;
  type: NodeType;
  config: Record<string, unknown>;
  schema?: EtlNodeSchema;
};

export type EtlJoinKeyRow = {
  left: string;
  right: string;
};

export type EtlAggregationRow = {
  column: string;
  op: string;
  alias?: string;
};

export type EtlBacktestingEngineOption = {
  key: string;
  label: string;
  description?: string;
};

export type EtlBacktestingMetricOption = {
  key: string;
  label: string;
  description?: string;
};

export type EtlBacktestingSegmentSlot = {
  id?: string;
  column: string;
  persistedIndex?: number | null;
};

export type EtlUnionMatrixItem = {
  column: string;
  present: number;
  total: number;
  types: string[];
};

export type EtlFilePickerMutation = {
  isPending: boolean;
  mutate: (payload: { key: string; extensions: string[] }) => void;
};

export type EtlSaveFilePickerMutation = {
  isPending: boolean;
  mutate: (payload: { key: string; extension: string }) => void;
};

export type ModelScoringDiagnosticMutation = {
  data?: ModelScoringDiagnostic;
  error: unknown;
  isError: boolean;
  isPending: boolean;
  mutate: (variables?: { metadataOnly?: boolean; modelPath?: string; modelFormat?: string }) => void;
};

export type ModelScoringDiagnosticPanelComponent = ComponentType<{
  diagnostic?: ModelScoringDiagnostic;
  disabled?: boolean;
  errorMessage?: string | null;
  pending?: boolean;
  tr: (es: string, en: string) => string;
  onValidate: () => void;
}>;

export interface EtlTransformContext {
  ADD_COLUMN_MODES: ReadonlyArray<EtlTransformOption>;
  DATA_TYPE_OPTIONS: ReadonlyArray<string>;
  FILTER_OPERATOR_OPTIONS: ReadonlyArray<EtlTransformOption>;
  KEEP_DUPLICATE_OPTIONS: ReadonlyArray<EtlTransformOption>;
  AlertTriangle: LucideIcon;
  ArrowDown: LucideIcon;
  ArrowRight: LucideIcon;
  ArrowUp: LucideIcon;
  CheckCircle2: LucideIcon;
  CheckSquare: LucideIcon;
  GitBranch: LucideIcon;
  KeyRound: LucideIcon;
  ListTree: LucideIcon;
  Plus: LucideIcon;
  RefreshCw: LucideIcon;
  ShieldCheck: LucideIcon;
  Square: LucideIcon;
  X: LucideIcon;
  applySortRows: (rows: EtlSortRow[]) => Record<string, unknown>;
  availableColumns: string[];
  availableSchema: Record<string, string>;
  castDraftColumn: string;
  castDraftType: string;
  cleanFilterRows: (rows: EtlFilterRow[]) => EtlFilterRow[];
  compatibleDtypes: (left?: string, right?: string) => boolean;
  csvList: (value: unknown) => string;
  entriesToMapping: (entries: EtlMappingEntry[]) => Record<string, string>;
  filterRows: (value: unknown) => EtlFilterRow[];
  mappingEntries: (value: unknown) => EtlMappingEntry[];
  moveListItem: <T>(items: T[], index: number, direction: -1 | 1) => T[];
  parseCsvList: (value: string) => string[];
  renameDraftColumn: string;
  renameDraftName: string;
  renderColumnChecklist: (props: {
    columns: string[];
    selected: string[];
    onChange: (next: string[]) => void;
    schema?: Record<string, string>;
    emptyMessage?: string;
  }) => ReactNode;
  renderColumnControl: (
    value: string,
    onChange: (value: string) => void,
    placeholder: string,
    options?: string[],
    forceSelect?: boolean,
  ) => ReactNode;
  setCastDraftColumn: (value: string) => void;
  setCastDraftType: (value: string) => void;
  setEtlCfg: (key: string, value: unknown) => void;
  setEtlCfgMany: (patch: Record<string, unknown>) => void;
  setRenameDraftColumn: (value: string) => void;
  setRenameDraftName: (value: string) => void;
  sortRows: (config: Record<string, unknown>) => EtlSortRow[];
  state: { config: Record<string, unknown> };
  suggestedCastMapping: (columns: string[], schema: Record<string, string>) => Record<string, string>;
  suggestedCastType: (column: string, dtype?: string) => string;
  toggleListItem: (items: string[], item: string) => string[];
  tr: (es: string, en: string) => string;
  type: string;
}

export interface EtlNodeConfigContext extends EtlTransformContext {
  AGGREGATION_OPTIONS: ReadonlyArray<EtlTransformOption>;
  BACKTESTING_DEFAULT_METRIC_KEYS: ReadonlyArray<string>;
  BACKTESTING_ENGINE_OPTIONS: ReadonlyArray<EtlBacktestingEngineOption>;
  BACKTESTING_METRICS: ReadonlyArray<EtlBacktestingMetricOption>;
  BarChart3: LucideIcon;
  CalendarDays: LucideIcon;
  DATASET_COMPARISON_TOGGLES: ReadonlyArray<EtlComparisonToggleOption>;
  Download: LucideIcon;
  FileCode2: LucideIcon;
  FolderOpen: LucideIcon;
  JOIN_HOW_OPTIONS: ReadonlyArray<EtlTransformOption>;
  MODEL_SCORING_EXTENSIONS: ReadonlyArray<string>;
  MODEL_SCORING_FORMATS: ReadonlyArray<EtlTransformOption>;
  ModelScoringDiagnosticPanel: ModelScoringDiagnosticPanelComponent;
  ShieldAlert: LucideIcon;
  UNION_HOW_OPTIONS: ReadonlyArray<EtlUnionOption>;
  UNION_MAX_INPUT_ROWS: number;
  activeBacktestingEngine: string;
  activeBacktestingMetricKeys: string[];
  activeBacktestingMetricSet: Set<string>;
  addScoringFeature: (column?: string) => void;
  aggregationWarning: (
    dtype: string,
    op: string,
    column: string,
    tr: (es: string, en: string) => string,
  ) => string | null | undefined;
  applyJoinKeyRows: (
    rows: EtlJoinKeyRow[],
    options?: { preserveDraftRows?: boolean },
  ) => Record<string, unknown>;
  backtestingColumnOptions: (value: string) => string[];
  backtestingPeriodColumn: string;
  backtestingRequiredColumnsReady: boolean;
  backtestingSegmentColumns: string[];
  backtestingSegmentSlots: EtlBacktestingSegmentSlot[];
  backtestingThresholdDraft: string;
  backtestingThresholdValue: number;
  backtestingUsesExplicitPrediction: boolean;
  backtestingVisiblePeriodColumn: string;
  backtestingVisibleYPredColumn: string;
  backtestingVisibleYProbaColumn: string;
  backtestingVisibleYTrueColumn: string;
  backtestingWarnings: string[];
  backtestingYPredColumn: string;
  backtestingYProbaColumn: string;
  backtestingYTrueColumn: string;
  columnsForDataset: (pathKey: string, nodeKey: string, defaultIndex?: number) => string[];
  commitBacktestingThresholdDraft: () => void;
  etlInputOptions: EtlDatasetOption[];
  etlNodeIdFromPath: (value: unknown) => string;
  etlOutputToken: (nodeId: string) => string;
  inferOutputExtension: (type: NodeType) => string;
  joinKeyRows: (config: Record<string, unknown>) => EtlJoinKeyRow[];
  modelScoringDiagnostic: ModelScoringDiagnosticMutation;
  moveScoringFeature: (index: number, direction: -1 | 1) => void;
  patchAggregationRow: (
    rows: EtlAggregationRow[],
    index: number,
    patch: Partial<EtlAggregationRow>,
  ) => EtlAggregationRow[];
  pickEtlFile: EtlFilePickerMutation;
  pickEtlSaveFile: EtlSaveFilePickerMutation;
  projectErrorMessage: (error: unknown, fallback: string) => string;
  renderEtlDatasetSelect: (
    label: string,
    pathKey: string,
    nodeKey: string,
    emptyLabel?: string,
    defaultIndex?: number,
  ) => ReactNode;
  renderInputSchemaSummary: () => ReactNode;
  renderEtlNodeGuide: () => ReactNode;
  schemaForDataset: (pathKey: string, nodeKey: string, defaultIndex?: number) => EtlNodeSchema | undefined;
  scoringArtifactSklearnVersion: string;
  scoringBucketColumn: string;
  scoringDiagnostic?: ModelScoringDiagnostic;
  scoringFeatures: string[];
  scoringPredictionColumn: string;
  scoringProbaColumn: string;
  scoringRuntimeSklearnVersion: string;
  scoringSklearnPolicy: string;
  scoringUsesManualFeatures: boolean;
  scriptPickError: string | null;
  selectedSingleInputOption?: EtlDatasetOption | null;
  selectedUnionDatasetOptions: EtlDatasetOption[];
  setBacktestingEmptySegmentRows: Dispatch<SetStateAction<number>>;
  setBacktestingMetricEnabled: (metricKey: string, enabled: boolean) => void;
  setBacktestingThresholdValue: (value: number) => void;
  suggestComparableColumnRows: (
    leftColumns: string[],
    rightColumns: string[],
    excludedLeft?: Set<string>,
  ) => EtlJoinKeyRow[];
  suggestJoinKeyRows: (leftColumns: string[], rightColumns: string[]) => EtlJoinKeyRow[];
  suggestedGroupAggregations: (
    columns: string[],
    schema: Record<string, string>,
  ) => EtlAggregationRow[];
  type: NodeType;
  unionInputRows: (value: unknown) => string[];
  unionMatrix: EtlUnionMatrixItem[];
  updateBacktestingThresholdDraft: (value: string) => void;
  updateScoringFeature: (index: number, column: string) => void;
  workflowId?: number | null;
}
