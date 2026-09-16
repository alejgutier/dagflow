import type { EtlNodeConfigContext } from "./EtlTransformContext";

interface EtlNodeFamilyProps {
  ctx: EtlNodeConfigContext;
}

export function EtlOutputNodeConfig({ ctx }: EtlNodeFamilyProps) {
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

  return (
    <>
            {["etl_write_csv", "etl_write_excel", "etl_write_parquet"].includes(type) && (() => {
              const extension = inferOutputExtension(type);
              const outputPath = String(state.config.output_path ?? "").trim();
              return (
                <div className="space-y-4">
                  <div className="rounded-lg border border-line bg-bg-hover/20 p-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-ink-muted">
                          <Download className="h-4 w-4" />
                          {tr("Destino", "Destination")}
                        </div>
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          <span className="rounded-md border border-line bg-bg-input px-2 py-1 text-xs font-bold uppercase text-ink-secondary">
                            .{extension}
                          </span>
                          <span
                            className={
                              "rounded-md border px-2 py-1 text-xs font-semibold " +
                              (outputPath
                                ? "border-emerald-300/70 bg-emerald-50 text-emerald-800 dark:border-emerald-500/35 dark:bg-emerald-500/10 dark:text-emerald-200"
                                : "border-amber-300/70 bg-amber-50 text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200")
                            }
                          >
                            {outputPath ? tr("Salida lista", "Output ready") : tr("Salida pendiente", "Output pending")}
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        className="btn-secondary"
                        onClick={() => pickEtlSaveFile.mutate({ key: "output_path", extension })}
                        disabled={pickEtlSaveFile.isPending}
                      >
                        <FolderOpen className="h-4 w-4" />
                        {pickEtlSaveFile.isPending ? tr("Abriendo...", "Opening...") : tr("Guardar como", "Save as")}
                      </button>
                    </div>
                    <input
                      className="input-mono mt-3"
                      value={String(state.config.output_path ?? "")}
                      onChange={(e: any) => setEtlCfg("output_path", e.target.value)}
                      placeholder={`/data/output.${extension}`}
                    />
                    <label className="mt-3 flex items-start gap-3 rounded-lg border border-line bg-bg-panel px-3 py-2 text-sm text-ink-primary">
                      <input
                        type="checkbox"
                        className="mt-0.5"
                        checked={Boolean(state.config.overwrite ?? true)}
                        onChange={(event: any) => setEtlCfg("overwrite", event.target.checked)}
                      />
                      <span>
                        <span className="block font-semibold">
                          {tr("Sobrescribir si el archivo ya existe", "Overwrite if the file already exists")}
                        </span>
                        <span className="mt-0.5 block text-xs leading-5 text-ink-muted">
                          {tr(
                            "Si lo desactivas, Dagflow detiene el nodo antes de escribir cuando encuentra un archivo con la misma ruta.",
                            "When disabled, Dagflow stops the node before writing if a file already exists at the same path.",
                          )}
                        </span>
                      </span>
                    </label>
                  </div>

                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    {type === "etl_write_excel" && (
                      <div className="rounded-lg border border-line bg-bg-panel p-3">
                        <label className="label">{tr("Hoja", "Sheet")}</label>
                        <input
                          className="input mt-1"
                          value={String(state.config.sheet_name ?? "data")}
                          onChange={(e: any) => setEtlCfg("sheet_name", e.target.value)}
                          placeholder="data"
                        />
                      </div>
                    )}
                    {type === "etl_write_csv" && (
                      <div className="rounded-lg border border-line bg-bg-panel p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label className="label">{tr("Separador", "Separator")}</label>
                          <div className="flex flex-wrap gap-1.5">
                            {[",", ";", "|", "\t"].map((separator: any) => (
                              <button
                                key={separator}
                                type="button"
                                className={
                                  "rounded-md border px-2 py-1 font-mono text-xs font-bold transition " +
                                  (String(state.config.separator ?? ",") === separator
                                    ? "border-brand-400/60 bg-brand-500/10 text-brand-700 dark:text-brand-100"
                                    : "border-line bg-bg-input text-ink-secondary hover:bg-bg-hover")
                                }
                                onClick={() => setEtlCfg("separator", separator)}
                              >
                                {separator === "\t" ? "TAB" : separator}
                              </button>
                            ))}
                          </div>
                        </div>
                        <input
                          className="input mt-2 max-w-32 font-mono"
                          value={String(state.config.separator ?? ",")}
                          onChange={(e: any) => setEtlCfg("separator", e.target.value)}
                        />
                      </div>
                    )}
                  </div>
                </div>
              );
            })()}

            {type === "etl_table_preview" && (
              <div className="rounded-xl border border-amber-400/35 bg-amber-500/10 p-4">
                <div className="text-sm font-semibold text-amber-700 dark:text-amber-200">
                  {tr("Nodo retirado", "Retired node")}
                </div>
                <p className="mt-2 text-xs leading-5 text-ink-secondary">
                  {tr(
                    "Table Preview quedó reemplazado por la previsualización nativa de cada nodo. Haz clic derecho sobre cualquier nodo ETL y usa Previsualizar.",
                    "Table Preview was replaced by native preview on every node. Right-click any ETL node and use Preview.",
                  )}
                </p>
              </div>
            )}
    </>
  );
}
