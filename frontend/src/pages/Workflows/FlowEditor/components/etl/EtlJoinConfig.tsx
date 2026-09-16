import { T } from "../../../../../lib/i18n";
import type { EtlNodeConfigContext } from "./EtlTransformContext";

interface EtlNodeFamilyProps {
  ctx: EtlNodeConfigContext;
}

export function EtlJoinConfig({ ctx }: EtlNodeFamilyProps) {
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

  if (!(type === "etl_join")) return null;

  return (() => {
              const leftSchema = schemaForDataset("left_path", "left_node_key", 0);
              const rightSchema = schemaForDataset("right_path", "right_node_key", 1);
              const leftColumns = leftSchema?.columns ?? [];
              const rightColumns = rightSchema?.columns ?? [];
              const suggestedRows = suggestJoinKeyRows(leftColumns, rightColumns);
              const exactRows = leftColumns
                .filter((column: any) => rightColumns.includes(column))
                .map((column: any) => ({ left: column, right: column }));
              return (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    {renderEtlDatasetSelect(tr("Tabla izquierda", "Left table"), "left_path", "left_node_key", undefined, 0)}
                    {renderEtlDatasetSelect(tr("Tabla derecha", "Right table"), "right_path", "right_node_key", undefined, 1)}
                  </div>
                  <div className="rounded-lg border border-line bg-bg-hover/20 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                          {tr("Asistente de llaves", "Key assistant")}
                        </div>
                        <div className="mt-0.5 text-xs text-ink-secondary">
                          {leftColumns.length} <T es={"columnas izquierdas ·"} en={"left columns"} /> {rightColumns.length} <T es={"columnas derechas ·"} en={"right columns ·"} /> {suggestedRows.length} {tr("sugerencia(s)", "suggestion(s)")}
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          className="btn-secondary"
                          disabled={!suggestedRows.length}
                          onClick={() => setEtlCfgMany(applyJoinKeyRows(suggestedRows.length ? suggestedRows : [{ left: "", right: "" }]))}
                        >
                          <KeyRound className="h-4 w-4" />
                          {tr("Sugerir llaves", "Suggest keys")}
                        </button>
                        <button
                          type="button"
                          className="btn-secondary"
                          disabled={!exactRows.length}
                          onClick={() => setEtlCfgMany(applyJoinKeyRows(exactRows.length ? exactRows : [{ left: "", right: "" }]))}
                        >
                          {tr("Comunes exactas", "Exact common")}
                        </button>
                      </div>
                    </div>
                    {suggestedRows.length ? (
                      <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2">
                        {suggestedRows.slice(0, 6).map((row: any) => (
                          <div key={`${row.left}-${row.right}`} className="rounded-md border border-line bg-bg-input px-2 py-1.5">
                            <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 font-mono text-[11px]">
                              <span className="truncate text-ink-primary">{row.left}</span>
                              <span className="text-ink-muted">=</span>
                              <span className="truncate text-ink-primary">{row.right}</span>
                            </div>
                            <div className="mt-0.5 truncate font-mono text-[10px] text-ink-muted">
                              {(leftSchema?.schema[row.left] ?? "Unknown")} / {(rightSchema?.schema[row.right] ?? "Unknown")}
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="mt-3 rounded-md border border-dashed border-line px-3 py-2 text-xs text-ink-muted">
                        {tr(
                          "No hay coincidencias obvias. Selecciona las llaves manualmente o revisa nombres/tipos.",
                          "No obvious matches. Select keys manually or review names/types.",
                        )}
                      </div>
                    )}
                  </div>
                  <div className="space-y-2">
                    <label className="label">{tr("Llaves de join", "Join keys")}</label>
                    {joinKeyRows(state.config).map((item: any, index: any, rows: any) => (
                      <div key={index} className="space-y-1">
                        <div className="grid grid-cols-[1fr_1fr_auto] gap-2">
                          {renderColumnControl(
                            item.left,
                            (value: any) => {
                              const next = rows.map((row: any, rowIndex: any) => rowIndex === index ? { ...row, left: value } : row);
                              setEtlCfgMany(applyJoinKeyRows(next, { preserveDraftRows: true }));
                            },
                            "",
                            leftColumns,
                          )}
                          {renderColumnControl(
                            item.right,
                            (value: any) => {
                              const next = rows.map((row: any, rowIndex: any) => rowIndex === index ? { ...row, right: value } : row);
                              setEtlCfgMany(applyJoinKeyRows(next, { preserveDraftRows: true }));
                            },
                            "",
                            rightColumns,
                          )}
                          <button
                            type="button"
                            className="btn-secondary px-2"
                            onClick={() => setEtlCfgMany(applyJoinKeyRows(rows.filter((_: any, rowIndex: any) => rowIndex !== index), { preserveDraftRows: true }))}
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </div>
                        {(item.left || item.right) && (
                          <div className="pl-1 font-mono text-[10px] text-ink-muted">
                            {(leftSchema?.schema[item.left] ?? "Unknown")} = {(rightSchema?.schema[item.right] ?? "Unknown")}
                          </div>
                        )}
                      </div>
                    ))}
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => setEtlCfgMany(applyJoinKeyRows(joinKeyRows(state.config).concat({ left: "", right: "" }), { preserveDraftRows: true }))}
                    >
                      {tr("Agregar llave", "Add key")}
                    </button>
                  </div>
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    <div>
                      <label className="label">{tr("Tipo de join", "Join type")}</label>
                      <select className="input mt-1" value={String(state.config.how ?? "inner")} onChange={(e: any) => setEtlCfg("how", e.target.value)}>
                          {JOIN_HOW_OPTIONS.map((option: any) => (
                            <option key={option.value} value={option.value}>{tr(option.labelEs, option.labelEn)}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="label">{tr("Sufijo para repetidas", "Repeated-column suffix")}</label>
                        <input className="input mt-1" value={String(state.config.suffix ?? "_right")} onChange={(e: any) => setEtlCfg("suffix", e.target.value)} />
                      </div>
                  </div>
                </div>
              );
  })();
}
