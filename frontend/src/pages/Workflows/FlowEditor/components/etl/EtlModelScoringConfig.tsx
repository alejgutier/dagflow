import { T } from "../../../../../lib/i18n";
import type { EtlNodeConfigContext } from "./EtlTransformContext";

interface EtlNodeFamilyProps {
  ctx: EtlNodeConfigContext;
}

export function EtlModelScoringConfig({ ctx }: EtlNodeFamilyProps) {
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

  if (!(type === "etl_model_scoring")) return null;
  const scoringMode = String(state.config.scoring_mode ?? "full") === "batch" ? "batch" : "full";

  return (
              <div className="space-y-4">
                <div className="rounded-lg border border-line bg-bg-hover/20 p-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="text-xs font-bold uppercase tracking-wider text-ink-muted">
                        {tr("Asistente de scoring", "Scoring assistant")}
                      </div>
                      <div className="mt-1 text-xs text-ink-secondary">
	                        {tr(
	                          "Carga un artefacto de modelo; Dagflow usará el orden de variables guardado en el modelo cuando esté disponible.",
	                          "Load a model artifact; Dagflow will use the feature order saved in the model when available.",
	                        )}
                      </div>
                    </div>
                    <span className="rounded-md border border-line bg-bg-input px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-ink-muted">
                      <T es={"Runtime aislado"} en={"Isolated runtime"} />
                    </span>
                  </div>
                  <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-3">
                    {[
                      {
                        label: tr("Dataset", "Dataset"),
                        ok: Boolean(state.config.input_path),
                        detail: selectedSingleInputOption?.label ?? tr("sin entrada", "no input"),
                      },
                      {
                        label: tr("Modelo", "Model"),
                        ok: Boolean(String(state.config.model_path ?? "").trim()),
                        detail: String(state.config.model_path ?? "") || tr("sin archivo", "no file"),
                      },
                      {
                        label: tr("sklearn PKL", "PKL sklearn"),
                        ok: Boolean(scoringArtifactSklearnVersion),
                        detail: scoringArtifactSklearnVersion || tr("por detectar", "detecting"),
                      },
                      {
                        label: tr("sklearn runtime", "runtime sklearn"),
                        ok: Boolean(scoringRuntimeSklearnVersion),
                        detail: scoringRuntimeSklearnVersion || tr("al ejecutar", "on run"),
                      },
	                      {
	                        label: tr("Variables", "Features"),
	                        ok:
	                          !scoringUsesManualFeatures ||
	                          (scoringFeatures.length > 0 &&
	                            scoringFeatures.every((column: any) => !availableColumns.length || availableColumns.includes(column))),
	                        detail: scoringUsesManualFeatures
	                          ? `${scoringFeatures.length} ${tr("manuales", "manual")}`
	                          : tr("desde artefacto", "from artifact"),
	                      },
	                      {
	                        label: tr("Ejecución", "Execution"),
	                        ok: true,
	                        detail:
	                          scoringMode === "full"
	                            ? tr("dataset completo", "full dataset")
	                            : `${Number(state.config.batch_size ?? 1000000).toLocaleString("es-CO")} / ${tr("lote", "batch")}`,
	                      },
                    ].map((item: any) => (
                      <div
                        key={item.label}
                        className={
                          "rounded-md border px-2.5 py-2 text-xs " +
                          (item.ok
                            ? "border-emerald-300/60 bg-emerald-50 text-emerald-800 dark:border-emerald-500/35 dark:bg-emerald-500/10 dark:text-emerald-200"
                            : "border-amber-300/70 bg-amber-50 text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200")
                        }
                      >
                        <div className="flex items-center gap-1.5 font-semibold">
                          {item.ok ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />}
                          {item.label}
                        </div>
                        <div className="mt-1 truncate font-mono text-[11px] opacity-85" title={String(item.detail)}>
                          {item.detail}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <ModelScoringDiagnosticPanel
                  diagnostic={scoringDiagnostic}
                  disabled={!workflowId}
                  errorMessage={
                    modelScoringDiagnostic.isError
                      ? projectErrorMessage(modelScoringDiagnostic.error, tr("No se pudo diagnosticar el modelo.", "Could not diagnose model."))
                      : null
                  }
                  pending={modelScoringDiagnostic.isPending}
                  tr={tr}
                  onValidate={() =>
                    modelScoringDiagnostic.mutate({
                      metadataOnly: false,
                      modelPath: String(state.config.model_path ?? "").trim(),
                      modelFormat: String(state.config.model_format ?? "auto").trim() || "auto",
                    })
                  }
                />

                <div className="grid grid-cols-1 gap-3 md:grid-cols-[1.2fr_0.8fr]">
                  <div>
                    <label className="label">{tr("Archivo o carpeta del modelo", "Model file or folder")}</label>
                    <div className="mt-1 grid grid-cols-[1fr_auto] gap-2">
                      <input
                        className="input-mono"
                        value={String(state.config.model_path ?? "")}
                        onChange={(event: any) => setEtlCfg("model_path", event.target.value)}
                        placeholder="/modelos/modelo.joblib"
                      />
                      <button
                        type="button"
                        className="btn-secondary"
                        onClick={() => pickEtlFile.mutate({ key: "model_path", extensions: [...MODEL_SCORING_EXTENSIONS] })}
                        disabled={pickEtlFile.isPending}
                      >
                        <FolderOpen className="h-4 w-4" />
                        {pickEtlFile.isPending ? tr("Abriendo...", "Opening...") : tr("Examinar", "Browse")}
                      </button>
                    </div>
                    <div className="mt-1 text-xs text-ink-muted">
                      {tr("Para TensorFlow SavedModel puedes pegar la ruta de la carpeta.", "For TensorFlow SavedModel you can paste the folder path.")}
                    </div>
                  </div>
                  <div>
                    <label className="label">{tr("Formato", "Format")}</label>
                    <select
                      className="input mt-1"
                      value={String(state.config.model_format ?? "auto")}
                      onChange={(event: any) => setEtlCfg("model_format", event.target.value)}
                    >
                      {MODEL_SCORING_FORMATS.map((option: any) => (
                        <option key={option.value} value={option.value}>
                          {tr(option.labelEs, option.labelEn)} · {option.hint}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

	                <div className="rounded-lg border border-line bg-bg-hover/20 p-3">
	                  <div className="flex flex-wrap items-center justify-between gap-2">
	                    <div>
	                      <label className="label">{tr("Variables del modelo", "Model features")}</label>
	                      <div className="mt-0.5 text-xs text-ink-muted">
	                        {tr(
	                          "Por defecto se leen del artefacto en el orden entrenado. Usa manual solo si el modelo no conserva metadatos.",
	                          "By default they are read from the artifact in training order. Use manual only when the model does not keep metadata.",
	                        )}
	                      </div>
	                    </div>
	                    <div className="flex flex-wrap gap-2">
	                      <button
	                        type="button"
	                        className={scoringUsesManualFeatures ? "btn-secondary" : "btn-primary"}
	                        onClick={() => setEtlCfgMany({ feature_source: "auto", feature_columns: [] })}
	                      >
	                        {tr("Auto artefacto", "Auto artifact")}
	                      </button>
	                      <button
	                        type="button"
	                        className={scoringUsesManualFeatures ? "btn-primary" : "btn-secondary"}
	                        onClick={() => setEtlCfg("feature_source", "manual")}
	                      >
	                        {tr("Override manual", "Manual override")}
	                      </button>
	                    </div>
	                  </div>
	                  {scoringUsesManualFeatures ? (
	                    <div className="mt-3 space-y-2">
	                      <div className="flex flex-wrap gap-2">
	                        <button
	                          type="button"
	                          className="btn-secondary"
	                          disabled={!availableColumns.length}
	                          onClick={() => setEtlCfg("feature_columns", availableColumns)}
	                        >
	                          <CheckSquare className="h-4 w-4" />
	                          {tr("Usar todas", "Use all")}
	                        </button>
	                        <button type="button" className="btn-secondary" onClick={() => addScoringFeature()}>
	                          <Plus className="h-4 w-4" />
	                          {tr("Agregar variable", "Add feature")}
	                        </button>
	                      </div>
	                      {scoringFeatures.length ? (
	                        scoringFeatures.map((column: any, index: any) => {
	                          const missing = Boolean(column && availableColumns.length && !availableColumns.includes(column));
	                          return (
	                            <div key={`${column}-${index}`} className="grid grid-cols-[32px_1fr_auto] items-center gap-2">
	                              <span className="rounded-md border border-line bg-bg-input px-2 py-2 text-center font-mono text-xs font-semibold text-ink-muted">
	                                {index + 1}
	                              </span>
	                              <div>
	                                {renderColumnControl(
	                                  column,
	                                  (value: any) => updateScoringFeature(index, value),
	                                  "",
	                                )}
	                                {missing && (
	                                  <div className="mt-1 text-[11px] text-amber-600 dark:text-amber-300">
	                                    {tr("No está en el dataset detectado.", "Not in the detected dataset.")}
	                                  </div>
	                                )}
	                              </div>
	                              <div className="flex gap-1">
	                                <button type="button" className="btn-secondary h-9 px-2" disabled={index === 0} onClick={() => moveScoringFeature(index, -1)}>
	                                  <ArrowUp className="h-4 w-4" />
	                                </button>
	                                <button type="button" className="btn-secondary h-9 px-2" disabled={index === scoringFeatures.length - 1} onClick={() => moveScoringFeature(index, 1)}>
	                                  <ArrowDown className="h-4 w-4" />
	                                </button>
	                                <button
	                                  type="button"
	                                  className="btn-secondary h-9 px-2"
	                                  onClick={() => setEtlCfg("feature_columns", scoringFeatures.filter((_: any, itemIndex: any) => itemIndex !== index))}
	                                >
	                                  <X className="h-4 w-4" />
	                                </button>
	                              </div>
	                            </div>
	                          );
	                        })
	                      ) : (
	                        <div className="rounded-lg border border-dashed border-line bg-bg-input px-3 py-4 text-xs text-ink-muted">
	                          {availableColumns.length
	                            ? tr("Agrega solo las columnas que el modelo espera.", "Add only the columns expected by the model.")
	                            : tr("Conecta o ejecuta un dataset para detectar columnas.", "Connect or run a dataset to detect columns.")}
	                        </div>
	                      )}
	                    </div>
	                  ) : (
	                    <div className="mt-3 rounded-lg border border-sky-300/40 bg-sky-50 px-3 py-2 text-xs text-sky-800 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-200">
	                      {tr(
	                        "Dagflow intentará leer feature_names_in_ u otros metadatos del artefacto y ordenará el dataset con esa lista.",
	                        "Dagflow will try to read feature_names_in_ or similar artifact metadata and order the dataset with that list.",
	                      )}
	                    </div>
	                  )}
	                </div>

	                <div className="rounded-lg border border-line bg-bg-hover/20 p-3">
	                  <div className="flex flex-wrap items-start justify-between gap-3">
	                    <div>
	                      <label className="label">{tr("Estrategia de ejecución", "Execution strategy")}</label>
	                      <div className="mt-0.5 text-xs text-ink-muted">
	                        {tr(
	                          "Completa procesa todo el dataset en una sola llamada al modelo. Usa lotes solo cuando necesites controlar memoria.",
	                          "Full scores the entire dataset in one model call. Use batches only when you need to control memory.",
	                        )}
	                      </div>
	                    </div>
	                    <div className="flex flex-wrap gap-2">
	                      <button
	                        type="button"
	                        className={scoringMode === "full" ? "btn-primary" : "btn-secondary"}
	                        onClick={() => setEtlCfg("scoring_mode", "full")}
	                      >
	                        {tr("Completa", "Full")}
	                      </button>
	                      <button
	                        type="button"
	                        className={scoringMode === "batch" ? "btn-primary" : "btn-secondary"}
	                        onClick={() => setEtlCfg("scoring_mode", "batch")}
	                      >
	                        {tr("Por lotes", "Batched")}
	                      </button>
	                    </div>
	                  </div>
	                  {scoringMode === "batch" && (
	                    <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
	                      <div>
	                        <label className="label">Bucket</label>
	                        <div className="mt-1">
	                          {renderColumnControl(
	                            scoringBucketColumn,
	                            (value: any) => setEtlCfg("bucket_column", value),
	                            tr("sin bucket", "no bucket"),
	                          )}
	                        </div>
	                      </div>
	                      <div>
	                        <label className="label">{tr("Tamaño de lote", "Batch size")}</label>
	                        <input
	                          className="input mt-1"
	                          type="number"
	                          min={1000}
	                          max={1000000}
	                          step={1000}
	                          value={Number(state.config.batch_size ?? 1000000)}
	                          onChange={(event: any) => setEtlCfg("batch_size", Number(event.target.value))}
	                        />
	                      </div>
	                    </div>
	                  )}
	                </div>
	                <div className="grid grid-cols-1 gap-3 md:grid-cols-[0.45fr_1.55fr]">
	                  <div>
	                    <label className="label">{tr("Clase positiva", "Positive class")}</label>
	                    <input
	                      className="input mt-1"
	                      type="number"
	                      min={0}
	                      max={20}
	                      value={Number(state.config.positive_class_index ?? 1)}
	                      onChange={(event: any) => setEtlCfg("positive_class_index", Number(event.target.value))}
	                    />
	                  </div>
	                  <div className="rounded-lg border border-sky-300/40 bg-sky-50 px-3 py-2 text-xs text-sky-800 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-200">
	                    {tr(
	                      "Las columnas de predicción y score se resuelven desde los metadatos del artefacto. Si el PKL no publica nombres, Dagflow usa prediction y score.",
	                      "Prediction and score columns are resolved from artifact metadata. If the PKL does not publish names, Dagflow uses prediction and score.",
	                    )}
	                  </div>
	                </div>
	                <div className="grid grid-cols-1 gap-3 md:grid-cols-[1fr_1.2fr]">
	                  <div>
	                    <label className="label"><T es={"Política scikit-learn"} en={"scikit-learn policy"} /></label>
	                    <select
	                      className="input mt-1"
	                      value={scoringSklearnPolicy}
	                      onChange={(event: any) => setEtlCfg("sklearn_version_policy", event.target.value)}
	                    >
	                      <option value="warn">{tr("Advertir si la versión no coincide", "Warn if version differs")}</option>
	                      <option value="strict">{tr("Bloquear si la versión no coincide", "Block if version differs")}</option>
	                      <option value="ignore">{tr("Ignorar versión", "Ignore version")}</option>
	                    </select>
	                  </div>
	                  <div className="rounded-lg border border-line bg-bg-hover/20 px-3 py-2 text-xs text-ink-secondary">
	                    {tr(
	                      "Para PKL/joblib, Dagflow prepara un runtime aislado de este nodo según la versión sklearn detectada y respeta el orden de variables del artefacto.",
	                      "For PKL/joblib, Dagflow prepares this node's isolated runtime from the detected sklearn version and preserves the artifact feature order.",
	                    )}
	                  </div>
	                </div>
	                <label className="flex items-center gap-2 rounded-lg border border-line bg-bg-hover/20 px-3 py-2 text-sm text-ink-primary">
                  <input
                    type="checkbox"
                    checked={Boolean(state.config.append_input ?? true)}
                    onChange={(event: any) => setEtlCfg("append_input", event.target.checked)}
                  />
                  {tr("Conservar columnas originales y agregar predicción/score", "Keep original columns and append prediction/score")}
                </label>
              </div>
  );
}
