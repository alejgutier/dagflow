import type { EtlNodeConfigContext } from "./EtlTransformContext";

interface EtlNodeFamilyProps {
  ctx: EtlNodeConfigContext;
}

export function EtlUnionConfig({ ctx }: EtlNodeFamilyProps) {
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

  if (!(type === "etl_union")) return null;

  return (
              <div className="space-y-4">
                <div>
                  <label className="label">{tr("Estrategia de unión", "Union strategy")}</label>
                  <select
                    className="input mt-1"
                    value={String(state.config.how ?? "vertical_relaxed")}
                    onChange={(event: any) => setEtlCfg("how", event.target.value)}
                  >
                    {UNION_HOW_OPTIONS.map((option: any) => (
                      <option key={option.value} value={option.value}>
                        {tr(option.labelEs, option.labelEn)}
                      </option>
                    ))}
                  </select>
                  <div className="helper">
                    {tr(
                      UNION_HOW_OPTIONS.find((option: any) => option.value === String(state.config.how ?? "vertical_relaxed"))?.descriptionEs ?? UNION_HOW_OPTIONS[0].descriptionEs,
                      UNION_HOW_OPTIONS.find((option: any) => option.value === String(state.config.how ?? "vertical_relaxed"))?.descriptionEn ?? UNION_HOW_OPTIONS[0].descriptionEn,
                    )}
                  </div>
                </div>
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="label">{tr("Datasets a unir", "Datasets to union")}</label>
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => setEtlCfg("input_paths", etlInputOptions.slice(0, UNION_MAX_INPUT_ROWS).map((option: any) => etlOutputToken(option.nodeId)))}
                      disabled={etlInputOptions.length === 0}
                    >
                      {tr("Usar conectados", "Use connected")}
                    </button>
                  </div>
                  {unionInputRows(state.config.input_paths).map((path: any, index: any, rows: any) => (
                    <div key={index} className="grid grid-cols-[1fr_auto] gap-2">
                      <select
                        className="input"
                        value={etlNodeIdFromPath(path) || path}
                        onChange={(event: any) => {
                          const next = rows.map((row: any, rowIndex: any) => rowIndex === index ? etlOutputToken(event.target.value) : row);
                          setEtlCfg("input_paths", next);
                        }}
                        disabled={etlInputOptions.length === 0}
                      >
                        {etlInputOptions.length === 0 ? (
                          <option value="">{tr("Conecta datasets anteriores", "Connect previous datasets")}</option>
                        ) : (
                          <>
                            <option value="">{tr("Selecciona dataset", "Select dataset")}</option>
                            {etlInputOptions.map((option: any) => (
                              <option key={option.nodeId} value={option.nodeId}>
                                {option.label}
                              </option>
                            ))}
                          </>
                        )}
                      </select>
                      <button
                        type="button"
                        className="btn-secondary px-2"
                        disabled={rows.length <= 2}
                        onClick={() => setEtlCfg("input_paths", rows.filter((_: any, rowIndex: any) => rowIndex !== index))}
                        title={tr("Quitar entrada", "Remove input")}
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => {
                      const rows = unionInputRows(state.config.input_paths);
                      const nextNode = etlInputOptions.find((option: any) => !rows.some((path: any) => etlNodeIdFromPath(path) === option.nodeId));
                      setEtlCfg("input_paths", rows.concat(nextNode ? etlOutputToken(nextNode.nodeId) : ""));
                    }}
                    disabled={unionInputRows(state.config.input_paths).length >= UNION_MAX_INPUT_ROWS}
                  >
                    <Plus className="h-4 w-4" />
                    {tr("Agregar dataset", "Add dataset")}
                  </button>
                </div>
                <div className="rounded-lg border border-line bg-bg-hover/20 p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-ink-muted">
                        {tr("Compatibilidad de columnas", "Column compatibility")}
                    </span>
                    <span className="rounded-md border border-line bg-bg-input px-2 py-1 text-xs font-semibold text-ink-secondary">
                      {selectedUnionDatasetOptions.length} {tr("dataset(s)", "dataset(s)")}
                    </span>
                    <span className="rounded-md border border-line bg-bg-input px-2 py-1 text-xs font-semibold text-ink-secondary">
                      {unionMatrix.filter((item: any) => item.present === item.total).length} {tr("comunes", "common")}
                    </span>
                    <span className="rounded-md border border-line bg-bg-input px-2 py-1 text-xs font-semibold text-ink-secondary">
                      {unionMatrix.filter((item: any) => item.types.length > 1).length} {tr("conflictos de tipo", "type conflicts")}
                    </span>
                  </div>
                  {unionMatrix.length ? (
                    <div className="mt-3 max-h-56 overflow-auto rounded-lg border border-line bg-bg-input">
                      <table className="min-w-full text-left text-xs">
                        <thead className="sticky top-0 bg-bg-panel text-[10px] uppercase tracking-wider text-ink-muted">
                          <tr>
                            <th className="px-3 py-2">{tr("Columna", "Column")}</th>
                            <th className="px-3 py-2">{tr("Presencia", "Presence")}</th>
                            <th className="px-3 py-2">{tr("Tipos", "Types")}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line">
                          {unionMatrix.map((item: any) => (
                            <tr key={item.column}>
                              <td className="px-3 py-2 font-mono font-semibold text-ink-primary">{item.column}</td>
                              <td className="px-3 py-2 text-ink-secondary">{item.present}/{item.total}</td>
                              <td className={item.types.length > 1 ? "px-3 py-2 font-mono text-amber-600 dark:text-amber-300" : "px-3 py-2 font-mono text-ink-muted"}>
                                {item.types.join(", ")}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="mt-3 rounded-lg border border-dashed border-line px-3 py-4 text-xs text-ink-muted">
                        {tr("Conecta o selecciona datasets para comparar columnas.", "Connect or select datasets to compare columns.")}
                    </div>
                  )}
                </div>
              </div>
  );
}
