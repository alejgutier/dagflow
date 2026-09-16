import type { EtlNodeConfigContext } from "./EtlTransformContext";

interface EtlNodeFamilyProps {
  ctx: EtlNodeConfigContext;
}

export function EtlModelBacktestingConfig({ ctx }: EtlNodeFamilyProps) {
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

  if (!(type === "etl_model_backtesting")) return null;
  const backtestingAucMethod =
    String(state.config.auc_method ?? "approximate").trim().toLowerCase() === "exact"
      ? "exact"
      : "approximate";
  const backtestingAucBins = Math.max(
    10,
    Math.min(100000, Math.round(Number(state.config.auc_bins ?? 1000) || 1000)),
  );
  const backtestingAucBinOptions = Array.from(
    new Set([100, 1000, 10000, 100000, backtestingAucBins]),
  ).sort((left, right) => left - right);

  return (
              <div className="space-y-4">
                <div className="overflow-hidden rounded-xl border border-line bg-bg-panel shadow-sm">
                  <div className="border-b border-line bg-bg-hover/30 px-3 py-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-brand-400/35 bg-brand-500/10 text-brand-700 dark:text-brand-200">
                          <BarChart3 className="h-5 w-5" />
                        </span>
                        <div className="min-w-0">
                          <div className="truncate text-sm font-semibold text-ink-primary">
                            {tr("Backtesting del modelo", "Model backtesting")}
                          </div>
                          <div className="mt-1 flex flex-wrap gap-1.5 text-[10px] font-semibold">
                            <span className="rounded-md border border-line bg-bg-input px-2 py-0.5 text-ink-secondary">
                              {availableColumns.length
                                ? `${availableColumns.length} ${tr("columnas", "columns")}`
                                : tr("sin columnas detectadas", "no detected columns")}
                            </span>
                            <span
                              className={
                                "rounded-md border px-2 py-0.5 " +
                                (backtestingRequiredColumnsReady && !backtestingWarnings.length
                                  ? "border-emerald-300/70 bg-emerald-50 text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-500/10 dark:text-emerald-200"
                                  : "border-amber-300/70 bg-amber-50 text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200")
                              }
                            >
                              {backtestingRequiredColumnsReady && !backtestingWarnings.length
                                ? tr("listo", "ready")
                                : tr("pendiente", "pending")}
                            </span>
                          </div>
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-2 text-[10px] sm:grid-cols-5">
                        {[
                          [tr("Objetivo", "Target"), backtestingVisibleYTrueColumn],
                          [tr("Score", "Score"), backtestingVisibleYProbaColumn],
                          [tr("Predicción", "Prediction"), backtestingVisibleYPredColumn],
                          [tr("Cortes", "Breakdowns"), backtestingSegmentColumns.length || backtestingVisiblePeriodColumn ? tr("activos", "active") : ""],
                          [tr("Motor", "Engine"), activeBacktestingEngine === "sklearn" ? "scikit-learn" : "Polars"],
                        ].map(([label, value]) => (
                          <div key={String(label)} className="min-w-[78px] rounded-lg border border-line bg-bg-input px-2 py-1.5">
                            <div className="font-bold uppercase tracking-wider text-ink-muted">{String(label)}</div>
                            <div className="mt-0.5 truncate font-mono text-[11px] font-semibold text-ink-primary" title={String(value || "")}>
                              {String(value || "")}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div>
                    <label className="label">{tr("Variable objetivo (y_true)", "Target variable (y_true)")}</label>
                    <div className="mt-1">
                      {renderColumnControl(
                        backtestingYTrueColumn,
                        (value: any) => setEtlCfgMany({ y_true_column: value, target_column: value }),
                        "",
                        backtestingColumnOptions(backtestingYTrueColumn),
                        true,
                      )}
                    </div>
                  </div>
                  <div>
                    <label className="label">{tr("Score del modelo (y_proba)", "Model score (y_proba)")}</label>
                    <div className="mt-1">
                      {renderColumnControl(
                        backtestingYProbaColumn,
                        (value: any) => setEtlCfgMany({ y_proba_column: value, score_column: value }),
                        "",
                        backtestingColumnOptions(backtestingYProbaColumn),
                        true,
                      )}
                    </div>
                  </div>
                  <div>
                    <label className="label">{tr("Predicción opcional (y_pred)", "Optional prediction (y_pred)")}</label>
                    <div className="mt-1">
                      {renderColumnControl(
                        backtestingYPredColumn,
                        (value: any) => setEtlCfg("y_pred_column", value),
                        "",
                        backtestingColumnOptions(backtestingYPredColumn),
                        true,
                      )}
                    </div>
                  </div>
                  <div>
                    <label className="label">{tr("Período (period)", "Period (period)")}</label>
                    <div className="mt-1">
                      {renderColumnControl(backtestingPeriodColumn, (value: any) => setEtlCfg("period_column", value), "", backtestingColumnOptions(backtestingPeriodColumn), true)}
                    </div>
                  </div>
                  <div className="md:col-span-2">
                    <div className="flex items-center justify-between gap-3">
                      <label className="label">{tr("Segmentos de análisis (segment_columns)", "Analysis segments (segment_columns)")}</label>
                      <span className="rounded-md border border-line bg-bg-input px-2 py-1 text-[10px] font-semibold text-ink-muted">
                        {backtestingSegmentColumns.length}/3
                      </span>
                    </div>
                    <div className="mt-2 space-y-2 rounded-lg border border-line bg-bg-hover/20 p-2">
                      {backtestingSegmentSlots.length === 0 && (
                        <div className="rounded-md border border-dashed border-line bg-bg-panel px-3 py-3 text-xs text-ink-muted">
                          {tr(
                            "Opcional: agrega hasta 3 columnas para analizar el modelo por segmento, subsegmento o canal.",
                            "Optional: add up to 3 columns to analyze the model by segment, subsegment or channel.",
                          )}
                        </div>
                      )}
                      {backtestingSegmentSlots.map((slot: any, index: any) => (
                        <div key={slot.id} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2">
                          <span className="flex h-8 w-8 items-center justify-center rounded-md border border-line bg-bg-panel text-[11px] font-bold text-ink-muted">
                            {index + 1}
                          </span>
                          {renderColumnControl(
                            slot.column,
                            (value: any) => {
                              const next = [...backtestingSegmentColumns];
                              if (slot.persistedIndex == null) {
                                if (value) next.push(value);
                                setBacktestingEmptySegmentRows((current: any) => Math.max(0, current - 1));
                              } else {
                                next[slot.persistedIndex] = value;
                              }
                              const cleaned = Array.from(new Set(next.map((item: any) => item.trim()).filter(Boolean))).slice(0, 3);
                              setEtlCfgMany({ segment_columns: cleaned, segment_column: cleaned[0] ?? "" });
                            },
                            "",
                            backtestingColumnOptions(slot.column),
                            true,
                          )}
                          <button
                            type="button"
                            className="btn-secondary px-2"
                            onClick={() => {
                              if (slot.persistedIndex == null) {
                                setBacktestingEmptySegmentRows((current: any) => Math.max(0, current - 1));
                              } else {
                                const cleaned = backtestingSegmentColumns.filter((_: any, itemIndex: any) => itemIndex !== slot.persistedIndex);
                                setEtlCfgMany({ segment_columns: cleaned, segment_column: cleaned[0] ?? "" });
                              }
                            }}
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </div>
                      ))}
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          className="btn-secondary"
                          disabled={backtestingSegmentSlots.length >= 3 || backtestingColumnOptions("").length === 0}
                          onClick={() => setBacktestingEmptySegmentRows((current: any) => Math.min(current + 1, Math.max(0, 3 - backtestingSegmentColumns.length)))}
                        >
                          <GitBranch className="h-4 w-4" />
                          {tr("Agregar segmento", "Add segment")}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
                <div className="rounded-lg border border-line bg-bg-hover/20 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <label className="label">{tr("Motor de cálculo", "Calculation engine")}</label>
                    <div className="inline-flex rounded-lg border border-line bg-bg-input p-1">
                      {BACKTESTING_ENGINE_OPTIONS.map((option: any) => {
                        const active = activeBacktestingEngine === option.key;
                        return (
                          <button
                            key={option.key}
                            type="button"
                            className={
                              "h-8 rounded-md px-3 text-xs font-semibold transition " +
                              (active
                                ? "bg-brand-500 text-white shadow-sm"
                                : "text-ink-secondary hover:bg-bg-hover hover:text-ink-primary")
                            }
                            onClick={() => setEtlCfg("engine", option.key)}
                          >
                            {option.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  {activeBacktestingEngine === "sklearn" && (
                    <div className="mt-3 rounded-md border border-emerald-300/70 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-500/10 dark:text-emerald-200">
                      <div className="font-semibold">
                        {tr("Dataset completo con scikit-learn", "Full dataset with scikit-learn")}
                      </div>
                      <div className="mt-0.5 text-[11px]">
                        {tr(
                          "Todas las filas válidas participan en las métricas para evitar sesgos. Este motor materializa el dataset en memoria; usa Polars cuando el volumen exceda la capacidad del equipo.",
                          "All valid rows participate in the metrics to avoid bias. This engine materializes the dataset in memory; use Polars when the volume exceeds the machine capacity.",
                        )}
                      </div>
                    </div>
                  )}
                  {activeBacktestingEngine === "polars" && (
                    <div className="mt-3 grid gap-3 rounded-md border border-sky-300/60 bg-sky-50 px-3 py-3 dark:border-sky-500/35 dark:bg-sky-500/10 md:grid-cols-2">
                      <div>
                        <label className="label">{tr("Cálculo de AUC y KS", "AUC and KS calculation")}</label>
                        <select
                          className="input mt-1 h-9 text-xs"
                          value={backtestingAucMethod}
                          onChange={(event) => setEtlCfg("auc_method", event.target.value)}
                        >
                          <option value="approximate">
                            {tr("Rápido — recomendado para grandes volúmenes", "Fast — recommended for large datasets")}
                          </option>
                          <option value="exact">
                            {tr("Exacto — solo para datasets pequeños", "Exact — small datasets only")}
                          </option>
                        </select>
                      </div>
                      <div>
                        <label className="label">{tr("Precisión de la aproximación", "Approximation precision")}</label>
                        <select
                          className="input mt-1 h-9 text-xs"
                          value={backtestingAucBins}
                          disabled={backtestingAucMethod === "exact"}
                          onChange={(event) => setEtlCfg("auc_bins", Number(event.target.value))}
                        >
                          {backtestingAucBinOptions.map((bins) => (
                            <option key={bins} value={bins}>
                              {bins.toLocaleString()} {tr("intervalos", "bins")}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="text-[11px] text-sky-900 dark:text-sky-100 md:col-span-2">
                        {backtestingAucMethod === "exact"
                          ? tr(
                              "El modo exacto conserva cada score distinto y puede requerir mucha memoria. Las demás métricas siguen siendo exactas.",
                              "Exact mode preserves every distinct score and can require substantial memory. All other metrics remain exact.",
                            )
                          : tr(
                              "Dagflow recorre la población una sola vez y calcula AUC/KS sobre una tabla compacta. Precision, recall, F1, accuracy y matriz de confusión permanecen exactas.",
                              "Dagflow scans the population once and calculates AUC/KS over a compact table. Precision, recall, F1, accuracy, and the confusion matrix remain exact.",
                            )}
                      </div>
                    </div>
                  )}
                </div>
                <div
                  className={
                    backtestingRequiredColumnsReady && !backtestingWarnings.length
                      ? "rounded-lg border border-emerald-300/70 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-500/10 dark:text-emerald-200"
                      : "rounded-lg border border-amber-300/70 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200"
                  }
                >
                  <div className="font-semibold">
                    {backtestingRequiredColumnsReady && !backtestingWarnings.length
                      ? tr("Target y score listos", "Target and score ready")
                      : tr("Revisa antes de ejecutar", "Review before running")}
                  </div>
                  <div className="mt-1 space-y-1">
                    {!backtestingRequiredColumnsReady || backtestingWarnings.length ? (
                      backtestingWarnings.length ? (
                        backtestingWarnings.map((message: any) => <div key={message}>{message}</div>)
                      ) : (
                        <div>{tr("Conecta o ejecuta el input para detectar columnas.", "Connect or run the input to detect columns.")}</div>
                      )
                    ) : (
                      <div className="font-mono">
                        {backtestingYTrueColumn}:{availableSchema[backtestingYTrueColumn] ?? "Unknown"} ·{" "}
                        {backtestingYProbaColumn}:{availableSchema[backtestingYProbaColumn] ?? "Unknown"}
                        {backtestingYPredColumn
                          ? ` · ${backtestingYPredColumn}:${availableSchema[backtestingYPredColumn] ?? "Unknown"}`
                          : ""}
                      </div>
                    )}
                  </div>
                </div>
                <div className="rounded-lg border border-line bg-bg-hover/20 p-3">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <label className="label">{tr("Umbral de clasificación", "Classification threshold")}</label>
                      {backtestingUsesExplicitPrediction && (
                        <div className="mt-1 text-[11px] font-medium normal-case tracking-normal text-ink-muted">
                          {tr(
                            "No aplica mientras uses predicción opcional (y_pred).",
                            "Not applied while optional prediction (y_pred) is selected.",
                          )}
                        </div>
                      )}
                    </div>
                    <input
                      className={
                        "input-mono h-8 w-20 px-2 py-1 text-right text-xs font-semibold " +
                        (backtestingUsesExplicitPrediction ? "cursor-not-allowed opacity-60" : "")
                      }
                      inputMode="decimal"
                      value={backtestingThresholdDraft}
                      disabled={backtestingUsesExplicitPrediction}
                      onChange={(event: any) => updateBacktestingThresholdDraft(event.target.value)}
                      onBlur={commitBacktestingThresholdDraft}
                      onKeyDown={(event: any) => {
                        if (event.key === "Enter") {
                          event.currentTarget.blur();
                        }
                      }}
                      aria-label={tr("Umbral de clasificación", "Classification threshold")}
                    />
                  </div>
                  <input
                    className={
                      "mt-3 w-full accent-brand-500 " +
                      (backtestingUsesExplicitPrediction ? "cursor-not-allowed opacity-45" : "")
                    }
                    type="range"
                    min={0}
                    max={1}
                    step="any"
                    value={backtestingThresholdValue}
                    disabled={backtestingUsesExplicitPrediction}
                    onChange={(e: any) => setBacktestingThresholdValue(Number(e.target.value))}
                  />
                  <div className="mt-1 flex justify-between font-mono text-[10px] text-ink-muted">
                    <span>0.00</span>
                    <span>0.50</span>
                    <span>1.00</span>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {[0.3, 0.5, 0.7].map((threshold: any) => (
                      <button
                        key={threshold}
                        type="button"
                        className={
                          "rounded-md border px-2 py-1 font-mono text-[11px] font-semibold transition " +
                          (backtestingUsesExplicitPrediction
                            ? "cursor-not-allowed border-line bg-bg-input text-ink-muted opacity-60"
                            : backtestingThresholdValue === threshold
                            ? "border-brand-400/60 bg-brand-500/10 text-ink-primary"
                            : "border-line bg-bg-input text-ink-secondary hover:bg-bg-hover")
                        }
                        disabled={backtestingUsesExplicitPrediction}
                        onClick={() => setBacktestingThresholdValue(threshold)}
                      >
                        {threshold.toFixed(2)}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="rounded-lg border border-line bg-bg-hover/20 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-bold uppercase tracking-wider text-ink-muted">
                      {tr("Métricas a calcular", "Metrics to calculate")}
                    </div>
                    <button
                      type="button"
                      className="btn-secondary h-7 px-2 text-[10px]"
                      onClick={() => setEtlCfg("metrics", BACKTESTING_DEFAULT_METRIC_KEYS)}
                    >
                      <CheckSquare className="h-3.5 w-3.5" />
                      {tr("Todas", "All")}
                    </button>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {BACKTESTING_METRICS.map((metric: any) => (
                      <button
                        key={metric.key}
                        type="button"
                        className={
                          "inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-semibold transition " +
                          (activeBacktestingMetricSet.has(metric.key)
                            ? "border-brand-400/60 bg-brand-500/10 text-brand-700 dark:text-brand-100"
                            : "border-line bg-bg-input text-ink-muted hover:bg-bg-hover hover:text-ink-primary")
                        }
                        disabled={activeBacktestingMetricSet.has(metric.key) && activeBacktestingMetricKeys.length === 1}
                        onClick={() => setBacktestingMetricEnabled(metric.key, !activeBacktestingMetricSet.has(metric.key))}
                      >
                        {activeBacktestingMetricSet.has(metric.key) ? (
                          <CheckSquare className="h-3.5 w-3.5" />
                        ) : (
                          <Square className="h-3.5 w-3.5" />
                        )}
                        {metric.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
  );
}
