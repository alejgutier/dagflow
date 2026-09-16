import type { EtlNodeConfigContext } from "./EtlTransformContext";

interface EtlNodeFamilyProps {
  ctx: EtlNodeConfigContext;
}

export function EtlPsiConfig({ ctx }: EtlNodeFamilyProps) {
  const {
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
  } = ctx;

  if (!(type === "etl_psi")) return null;

  return (
              <div className="space-y-4">
                <div className="rounded-lg border border-line bg-bg-hover/20 p-3 text-xs text-ink-secondary">
                  {tr(
                    "PSI compara automaticamente el periodo mas reciente contra el periodo anterior usando la columna de fecha o periodo.",
                    "PSI automatically compares the most recent period against the previous period using the date or period column.",
                  )}
                </div>
                <div>
                  <label className="label">{tr("Columna de fecha o periodo", "Date or period column")}</label>
                  <div className="mt-1">
                    {renderColumnControl(
                      String(state.config.date_column ?? state.config.period_column ?? ""),
                      (value: any) => {
                        setEtlCfgMany({
                          date_column: value,
                          period_column: value,
                        });
                      },
                      "",
                    )}
                  </div>
                </div>
                <div className="rounded-lg border border-line bg-bg-hover/20 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <label className="label">{tr("Columnas PSI", "PSI columns")}</label>
                      <div className="mt-0.5 text-xs text-ink-muted">
                        {availableColumns.length
                          ? tr("Selecciona las variables cuya estabilidad quieres medir.", "Select the variables whose stability you want to measure.")
                          : tr("Conecta un dataset para detectar columnas.", "Connect a dataset to detect columns.")}
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        className="btn-secondary"
                        onClick={() =>
                          setEtlCfg(
                            "columns",
                            availableColumns.filter((column: any) => column !== String(state.config.date_column ?? state.config.period_column ?? "")),
                          )
                        }
                        disabled={!availableColumns.length}
                      >
                        <CheckSquare className="h-4 w-4" />
                        {tr("Todas", "All")}
                      </button>
                      <button type="button" className="btn-secondary" onClick={() => setEtlCfg("columns", [])}>
                        <Square className="h-4 w-4" />
                        {tr("Ninguna", "None")}
                      </button>
                    </div>
                  </div>
                  <div className="mt-3">
                    {renderColumnChecklist({
                      columns: availableColumns.filter((column: any) => column !== String(state.config.date_column ?? state.config.period_column ?? "")),
                      selected: parseCsvList(csvList(state.config.columns)),
                      onChange: (next: any) => setEtlCfg("columns", next),
                      schema: availableSchema,
                      emptyMessage: tr("No hay columnas detectadas.", "No detected columns."),
                    })}
                  </div>
                </div>
                <div className="max-w-40">
                  <label className="label">{tr("Bins", "Bins")}</label>
                  <input
                    className="input mt-1"
                    type="number"
                    min={2}
                    max={50}
                    value={Number(state.config.bins ?? 10)}
                    onChange={(e: any) => setEtlCfg("bins", Number(e.target.value))}
                  />
                </div>
              </div>
  );
}
