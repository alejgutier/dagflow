import type { EtlNodeConfigContext } from "./EtlTransformContext";

interface EtlNodeFamilyProps {
  ctx: EtlNodeConfigContext;
}

export function EtlSourceNodeConfig({ ctx }: EtlNodeFamilyProps) {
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
            {["etl_read_csv", "etl_read_excel", "etl_read_parquet"].includes(type) && (() => {
              const inputPath = String(state.config.path ?? "").trim();
              const sourceMeta =
                type === "etl_read_csv"
                  ? { label: "CSV", extensions: ["csv", "txt"], placeholder: "/data/input.csv" }
                  : type === "etl_read_excel"
                    ? { label: "Excel", extensions: ["xlsx", "xlsm", "xls"], placeholder: "/data/input.xlsx" }
                    : { label: "Parquet", extensions: ["parquet"], placeholder: "/data/input.parquet" };
              return (
                <div className="space-y-4">
                  <div className="rounded-lg border border-line bg-bg-hover/20 p-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-ink-muted">
                          <FolderOpen className="h-4 w-4" />
                          {tr("Fuente de datos", "Data source")}
                        </div>
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          <span className="rounded-md border border-line bg-bg-input px-2 py-1 text-xs font-bold text-ink-secondary">
                            {sourceMeta.label}
                          </span>
                          <span
                            className={
                              "rounded-md border px-2 py-1 text-xs font-semibold " +
                              (inputPath
                                ? "border-emerald-300/70 bg-emerald-50 text-emerald-800 dark:border-emerald-500/35 dark:bg-emerald-500/10 dark:text-emerald-200"
                                : "border-amber-300/70 bg-amber-50 text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200")
                            }
                          >
                            {inputPath ? tr("Ruta lista", "Path ready") : tr("Ruta pendiente", "Path pending")}
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        className="btn-secondary"
                        onClick={() => pickEtlFile.mutate({ key: "path", extensions: sourceMeta.extensions })}
                        disabled={pickEtlFile.isPending}
                      >
                        <FolderOpen className="h-4 w-4" />
                        {pickEtlFile.isPending ? tr("Abriendo...", "Opening...") : tr("Explorar", "Browse")}
                      </button>
                    </div>
                    <div className="mt-3">
                      <input
                        className="input-mono"
                        value={String(state.config.path ?? "")}
                        onChange={(event: any) => setEtlCfg("path", event.target.value)}
                        placeholder={sourceMeta.placeholder}
                      />
                    </div>
                  </div>

                  {type === "etl_read_csv" && (
                    <div className="space-y-3">
                      <div className="grid grid-cols-1 gap-3 md:grid-cols-[1fr_180px]">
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
                            onChange={(event: any) => setEtlCfg("separator", event.target.value)}
                          />
                        </div>
                        <label className="flex items-center gap-3 rounded-lg border border-line bg-bg-panel p-3 text-sm text-ink-primary">
                          <input
                            type="checkbox"
                            checked={state.config.has_header !== false}
                            onChange={(event: any) => setEtlCfg("has_header", event.target.checked)}
                          />
                          <span>
                            <span className="block font-semibold">{tr("Tiene encabezado", "Has header")}</span>
                            <span className="mt-0.5 block text-xs text-ink-muted">
                              {tr("La primera fila define nombres de columnas.", "First row defines column names.")}
                            </span>
                          </span>
                        </label>
                      </div>
                      <div className="grid grid-cols-1 gap-3 md:grid-cols-[180px_1fr]">
                        <div className="rounded-lg border border-line bg-bg-panel p-3">
                          <label className="label">{tr("Inferir tipos", "Infer types")}</label>
                          <input
                            type="number"
                            min={0}
                            className="input mt-2"
                            value={String(state.config.infer_schema_length ?? 1000)}
                            onChange={(event: any) => {
                              const value = Number(event.target.value);
                              setEtlCfg("infer_schema_length", Number.isFinite(value) ? value : 1000);
                            }}
                          />
                          <p className="mt-1 text-[11px] leading-4 text-ink-muted">
                            {tr("Filas usadas para detectar tipos. 0 lee todas.", "Rows used to detect types. 0 reads all.")}
                          </p>
                        </div>
                        <div className="rounded-lg border border-line bg-bg-panel p-3">
                          <label className="label">{tr("Valores nulos", "Null values")}</label>
                          <input
                            className="input-mono mt-2"
                            value={String(state.config.null_values ?? "None,NULL,null,NaN,nan")}
                            onChange={(event: any) => setEtlCfg("null_values", event.target.value)}
                            placeholder="None,NULL,null,NaN,nan"
                          />
                          <p className="mt-1 text-[11px] leading-4 text-ink-muted">
                            {tr("Separados por coma. Agrega NA o N/A solo si en tu archivo significan nulo.", "Comma separated. Add NA or N/A only if they mean null in your file.")}
                          </p>
                        </div>
                      </div>
                      <label className="flex items-center gap-3 rounded-lg border border-amber-200 bg-amber-50/60 p-3 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100">
                        <input
                          type="checkbox"
                          checked={Boolean(state.config.ignore_errors)}
                          onChange={(event: any) => setEtlCfg("ignore_errors", event.target.checked)}
                        />
                        <span>
                          <span className="block font-semibold">{tr("Ignorar errores de parsing", "Ignore parsing errors")}</span>
                          <span className="mt-0.5 block text-xs text-amber-800/80 dark:text-amber-100/80">
                            {tr("Usalo solo si el CSV viene con valores irrecuperables; puede dejar nulos donde no pudo convertir.", "Use only for messy CSVs; values that cannot be converted may become null.")}
                          </span>
                        </span>
                      </label>
                    </div>
                  )}
                  {type === "etl_read_excel" && (
                    <div className="rounded-lg border border-line bg-bg-panel p-3">
                      <label className="label">{tr("Hoja", "Sheet")}</label>
                      <input
                        className="input mt-1"
                        value={String(state.config.sheet_name ?? "")}
                        onChange={(event: any) => setEtlCfg("sheet_name", event.target.value)}
                        placeholder={tr("vacío = primera hoja", "empty = first sheet")}
                      />
                    </div>
                  )}
                </div>
              );
            })()}

            {!["etl_read_csv", "etl_read_excel", "etl_read_parquet", "etl_join", "etl_union", "etl_dataset_comparison"].includes(type) && (
              <>
                {renderEtlDatasetSelect(tr("Dataset de entrada", "Input dataset"), "input_path", "input_node_key")}
                {renderInputSchemaSummary()}
              </>
            )}
    </>
  );
}
