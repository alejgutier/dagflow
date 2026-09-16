import { useTr } from "../../../../../lib/i18n";
import type { EtlNodeConfigContext } from "./EtlTransformContext";

interface EtlNodeFamilyProps {
  ctx: EtlNodeConfigContext;
}

export function EtlQualityReportsConfig({ ctx }: EtlNodeFamilyProps) {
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

  if (!(["etl_data_quality_profile", "etl_missing_values", "etl_duplicate_analysis"].includes(type))) return null;

  return (() => {
              const isDuplicateAnalysis = type === "etl_duplicate_analysis";
              const isQualityProfile = type === "etl_data_quality_profile";
              const selectedSubset = parseCsvList(csvList(state.config.subset));
              const selectedQualityReports = parseCsvList(csvList(state.config.selected_reports ?? state.config.reports));
              const activeQualityReports = selectedQualityReports.length
                ? selectedQualityReports
                : ["profile", "missing", "duplicates"];
              const qualityDateColumn = String(
                state.config.analysis_date_column ?? state.config.date_column ?? state.config.period_column ?? "",
              ).trim();
              const selectedPsiColumns = parseCsvList(csvList(state.config.psi_columns ?? state.config.columns));
              const selectedDuplicateSubset = parseCsvList(csvList(state.config.duplicate_subset ?? state.config.subset));
              const qualityReportOptions = [
                {
                  id: "profile",
                  icon: BarChart3,
                  title: tr("Perfil de columnas", "Column profile"),
                  description: tr("Tipos, nulos, cardinalidad y duplicados generales.", "Types, nulls, cardinality, and overall duplicates."),
                },
                {
                  id: "missing",
                  icon: AlertTriangle,
                  title: tr("Faltantes", "Missing values"),
                  description: tr("Conteo y porcentaje de nulos por columna.", "Null count and percentage by column."),
                },
                {
                  id: "duplicates",
                  icon: KeyRound,
                  title: tr("Duplicados", "Duplicates"),
                  description: tr("Duplicados por fila completa o llave de negocio.", "Duplicates by full row or business key."),
                },
                {
                  id: "trend",
                  icon: CalendarDays,
                  title: tr("Tendencias por fecha", "Date trends"),
                  description: tr("Evolución de filas, nulos y duplicados por fecha de análisis.", "Evolution of rows, nulls, and duplicates by analysis date."),
                },
                {
                  id: "psi",
                  icon: ShieldAlert,
                  title: "PSI",
                  description: tr("Estabilidad poblacional contra el periodo anterior.", "Population stability against the previous period."),
                },
              ];
              const setQualityReports = (reports: string[]) => {
                setEtlCfg("selected_reports", reports.length ? reports : ["profile"]);
              };
              const subsetUsesFullRow = isDuplicateAnalysis && selectedSubset.length === 0;
              const meta =
                type === "etl_data_quality_profile"
                  ? {
                      icon: BarChart3,
                      title: "Data Quality",
                      tone: "border-sky-300/60 bg-sky-50 text-sky-800 dark:border-sky-500/35 dark:bg-sky-500/10 dark:text-sky-100",
                      description: tr(
                        "Resume tipos, nulos, cardinalidad y duplicados para entender rápidamente la salud del dataset.",
                        "Summarizes types, nulls, cardinality, and duplicates to quickly understand dataset health.",
                      ),
                        chips: [tr("Tipos", "Types"), tr("Nulos", "Nulls"), tr("Duplicados", "Duplicates"), "PSI", tr("Tendencias", "Trends")],
                    }
                  : type === "etl_missing_values"
                    ? {
                        icon: AlertTriangle,
                        title: tr("Mapa de faltantes", "Missing-values map"),
                        tone: "border-amber-300/70 bg-amber-50 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100",
                        description: tr(
                          "Calcula faltantes absolutos y porcentuales por columna para priorizar limpieza de datos.",
                          "Calculates absolute and percentage missing values by column to prioritize data cleanup.",
                        ),
                        chips: [tr("Conteo", "Count"), "% missing", tr("Columnas críticas", "Critical columns")],
                      }
                    : {
                        icon: KeyRound,
                        title: tr("Análisis de duplicados", "Duplicate analysis"),
                        tone: "border-orange-300/70 bg-orange-50 text-orange-900 dark:border-orange-500/40 dark:bg-orange-500/10 dark:text-orange-100",
                        description: tr(
                          "Cuenta filas duplicadas usando toda la fila o una llave de negocio definida por columnas.",
                          "Counts duplicate rows using the full row or a business key defined by columns.",
                        ),
                        chips: [tr("Toda la fila", "Full row"), tr("Llave custom", "Custom key"), tr("Reporte JSON", "JSON report")],
                      };
              const Icon = meta.icon;
              return (
                <div className="space-y-4">
                  <div className={`rounded-xl border p-4 ${meta.tone}`}>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex min-w-0 items-start gap-3">
                        <div className="rounded-lg border border-current/20 bg-white/45 p-2 dark:bg-white/10">
                          <Icon className="h-5 w-5" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm font-bold">{meta.title}</div>
                          <p className="mt-1 text-xs opacity-85">{meta.description}</p>
                        </div>
                      </div>
                      <span className="rounded-md border border-current/25 bg-white/45 px-2 py-1 text-[11px] font-bold dark:bg-white/10">
                        {tr("Genera reporte", "Produces report")}
                      </span>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {meta.chips.map((chip: any) => (
                        <span key={chip} className="rounded-full border border-current/20 bg-white/45 px-2 py-1 text-[11px] font-semibold dark:bg-white/10">
                          {chip}
                        </span>
                      ))}
                    </div>
                  </div>

                  {isQualityProfile && (
                    <div className="space-y-4">
                      <div className="rounded-xl border border-line bg-bg-panel p-4">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div>
                            <div className="text-sm font-bold text-ink-primary">
                              {tr("Reportes a ejecutar", "Reports to run")}
                            </div>
                            <div className="mt-1 text-xs leading-5 text-ink-secondary">
                              {tr(
                                "Elige exactamente qué análisis debe producir este nodo. Puedes dejarlo liviano o convertirlo en una auditoría completa.",
                                "Choose exactly which analyses this node should produce. Keep it lightweight or turn it into a full audit.",
                              )}
                            </div>
                          </div>
                          <span className="rounded-md border border-line bg-bg-input px-2 py-1 text-xs font-bold text-ink-secondary">
                            {activeQualityReports.length} {tr("activo(s)", "active")}
                          </span>
                        </div>
                        <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2">
                          {qualityReportOptions.map((option: any) => {
                            const selected = activeQualityReports.includes(option.id);
                            const OptionIcon = option.icon;
                            return (
                              <button
                                key={option.id}
                                type="button"
                                className={
                                  "flex items-start gap-3 rounded-lg border p-3 text-left transition " +
                                  (selected
                                    ? "border-brand-400/60 bg-brand-500/10 shadow-sm"
                                    : "border-line bg-bg-input hover:bg-bg-hover")
                                }
                                onClick={() => setQualityReports(toggleListItem(activeQualityReports, option.id))}
                                aria-pressed={selected}
                              >
                                {selected ? (
                                  <CheckSquare className="mt-0.5 h-4 w-4 shrink-0 text-brand-500" />
                                ) : (
                                  <Square className="mt-0.5 h-4 w-4 shrink-0 text-ink-muted" />
                                )}
                                <span className="min-w-0">
                                  <span className="flex items-center gap-2 text-sm font-bold text-ink-primary">
                                    <OptionIcon className="h-4 w-4 text-brand-600" />
                                    {option.title}
                                  </span>
                                  <span className="mt-1 block text-xs leading-5 text-ink-secondary">{option.description}</span>
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {(activeQualityReports.includes("trend") || activeQualityReports.includes("psi")) && (
                        <div className="rounded-xl border border-line bg-bg-panel p-4">
                          <label className="label">{tr("Fecha de análisis", "Analysis date")}</label>
                          <div className="mt-1">
                            {renderColumnControl(
                              qualityDateColumn,
                              (value: any) => setEtlCfgMany({
                                analysis_date_column: value,
                                date_column: value,
                                period_column: value,
                              }),
                              "",
                            )}
                          </div>
                          <div className="helper">
                            {tr(
                              "Opcional. Si la eliges, las métricas se calculan por periodo; si la dejas vacía, Dagflow analiza toda la base.",
                              "Optional. If selected, metrics are calculated by period; if empty, Dagflow analyzes the full dataset.",
                            )}
                          </div>
                        </div>
                      )}

                      {activeQualityReports.includes("psi") && (
                        <div className="rounded-xl border border-line bg-bg-panel p-4">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                              <div className="text-sm font-bold text-ink-primary">PSI</div>
                              <div className="mt-1 text-xs leading-5 text-ink-secondary">
                                {tr(
                                  "Mide deriva de distribución usando la fecha de análisis. Si no eliges columnas, Dagflow usará todas excepto la fecha.",
                                  "Measures distribution drift using the analysis date. If no columns are selected, Dagflow uses all except the date.",
                                )}
                              </div>
                            </div>
                            <div className="w-28">
                              <label className="label">{tr("Bins", "Bins")}</label>
                              <input
                                className="input mt-1"
                                type="number"
                                min={2}
                                max={50}
                                value={Number(state.config.psi_bins ?? state.config.bins ?? 10)}
                                onChange={(event: any) => setEtlCfg("psi_bins", Number(event.target.value))}
                              />
                            </div>
                          </div>
                          <div className="mt-3 flex flex-wrap gap-2">
                            <button
                              type="button"
                              className="btn-secondary"
                              disabled={!availableColumns.length}
                              onClick={() => setEtlCfg("psi_columns", availableColumns.filter((column: any) => column !== qualityDateColumn))}
                            >
                              <CheckSquare className="h-4 w-4" />
                              {tr("Todas", "All")}
                            </button>
                            <button type="button" className="btn-secondary" onClick={() => setEtlCfg("psi_columns", [])}>
                              <Square className="h-4 w-4" />
                              {tr("Automático", "Automatic")}
                            </button>
                          </div>
                          <div className="mt-3">
                            {renderColumnChecklist({
                              columns: availableColumns.filter((column: any) => column !== qualityDateColumn),
                              selected: selectedPsiColumns,
                              onChange: (next: any) => setEtlCfg("psi_columns", next),
                              schema: availableSchema,
                              emptyMessage: tr("No hay columnas detectadas.", "No detected columns."),
                            })}
                          </div>
                        </div>
                      )}

                      {activeQualityReports.includes("duplicates") && (
                        <div className="rounded-xl border border-line bg-bg-panel p-4">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                              <div className="text-sm font-bold text-ink-primary">
                                {tr("Llave de duplicados", "Duplicate key")}
                              </div>
                              <div className="mt-1 text-xs leading-5 text-ink-secondary">
                                {tr(
                                  "Vacío analiza duplicados por fila completa. Selecciona columnas si la llave de negocio es diferente.",
                                  "Empty analyzes full-row duplicates. Select columns if the business key is different.",
                                )}
                              </div>
                            </div>
                            <button type="button" className="btn-secondary" onClick={() => setEtlCfg("duplicate_subset", [])}>
                              {tr("Usar fila completa", "Use full row")}
                            </button>
                          </div>
                          <div className="mt-3">
                            {renderColumnChecklist({
                              columns: availableColumns,
                              selected: selectedDuplicateSubset,
                              onChange: (next: any) => setEtlCfg("duplicate_subset", next),
                              schema: availableSchema,
                              emptyMessage: tr("No hay columnas detectadas.", "No detected columns."),
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {isDuplicateAnalysis ? (
                    <div className="rounded-xl border border-line bg-bg-panel p-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <div className="text-sm font-bold text-ink-primary">{tr("Llave para detectar duplicados", "Duplicate detection key")}</div>
                          <div className="mt-1 text-xs text-ink-muted">
                            {tr(
                              "Vacío compara el registro completo. Selecciona columnas cuando la definición de duplicado sea de negocio.",
                              "Empty compares the full row. Select columns when the duplicate definition is business-driven.",
                            )}
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            className={
                              "rounded-md border px-3 py-1.5 text-xs font-bold transition " +
                              (subsetUsesFullRow
                                ? "border-brand-400/60 bg-brand-500/10 text-brand-700 dark:text-brand-100"
                                : "border-line bg-bg-input text-ink-secondary hover:bg-bg-hover")
                            }
                            onClick={() => setEtlCfg("subset", [])}
                          >
                            {tr("Toda la fila", "Full row")}
                          </button>
                          <button
                            type="button"
                            className="rounded-md border border-line bg-bg-input px-3 py-1.5 text-xs font-bold text-ink-secondary transition hover:bg-bg-hover"
                            disabled={!availableColumns.length}
                            onClick={() => setEtlCfg("subset", availableColumns)}
                          >
                            {tr("Todas las columnas", "All columns")}
                          </button>
                        </div>
                      </div>

                      {availableColumns.length ? (
                        <div className="mt-4 max-h-72 space-y-2 overflow-auto pr-1">
                          {availableColumns.map((column: any) => {
                            const selected = !subsetUsesFullRow && selectedSubset.includes(column);
                            return (
                              <button
                                key={column}
                                type="button"
                                className={
                                  "grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-lg border px-3 py-2 text-left transition " +
                                  (selected
                                    ? "border-brand-400/55 bg-brand-500/10 shadow-sm shadow-brand-900/5"
                                    : "border-line bg-bg-input hover:bg-bg-hover")
                                }
                                onClick={() => setEtlCfg("subset", subsetUsesFullRow ? [column] : toggleListItem(selectedSubset, column))}
                              >
                                {selected ? (
                                  <CheckSquare className="h-4 w-4 text-brand-500" />
                                ) : (
                                  <Square className="h-4 w-4 text-ink-muted" />
                                )}
                                <span className="min-w-0">
                                  <span className="block truncate font-mono text-xs font-semibold text-ink-primary">{column}</span>
                                  <span className="mt-0.5 block font-mono text-[10px] text-ink-muted">
                                    {availableSchema[column] ?? tr("tipo desconocido", "unknown type")}
                                  </span>
                                </span>
                                {selected && (
                                  <span className="rounded-full border border-brand-300/40 bg-brand-500/10 px-2 py-0.5 text-[10px] font-bold text-brand-700 dark:text-brand-100">
                                    KEY
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="mt-4">
                          <label className="label">{tr("Columnas clave", "Key columns")}</label>
                          <input
                            className="input-mono mt-1"
                            value={csvList(state.config.subset)}
                            onChange={(event: any) => setEtlCfg("subset", parseCsvList(event.target.value))}
                            placeholder="cliente_id, fecha_corte"
                          />
                        </div>
                      )}

                      <div className="mt-4 rounded-lg border border-line bg-bg-hover/20 p-3">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                          {tr("Resumen", "Summary")}
                        </div>
                        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-ink-secondary">
                          <span className="rounded-full border border-line bg-bg-input px-2 py-1">
                            {subsetUsesFullRow
                              ? tr("Compara toda la fila", "Compares full row")
                              : tr(`${selectedSubset.length} ${tr("columna(s) llave", "key column(s)")}`, `${selectedSubset.length} ${tr("columna(s) llave", "key column(s)")}`)}
                          </span>
                          {!subsetUsesFullRow && selectedSubset.length > 0 && (
                            <span className="rounded-full border border-brand-300/50 bg-brand-500/10 px-2 py-1 font-mono text-[11px] text-brand-700 dark:text-brand-100">
                              {selectedSubset.slice(0, 4).join(", ")}
                              {selectedSubset.length > 4 ? ` +${selectedSubset.length - 4}` : ""}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                      {[
                        {
                          label: tr("Entrada", "Input"),
                          detail: selectedSingleInputOption?.label ?? tr("Dataset conectado", "Connected dataset"),
                          icon: FolderOpen,
                        },
                        {
                          label: tr("Cálculo", "Calculation"),
                          detail:
                            type === "etl_missing_values"
                              ? tr("Nulos por columna", "Nulls by column")
                              : tr("Perfil por columna", "Column profile"),
                          icon: ShieldCheck,
                        },
                        {
                          label: tr("Salida", "Output"),
                          detail: tr("Reporte JSON y preview", "JSON report and preview"),
                          icon: FileCode2,
                        },
                      ].map((item: any) => {
                        const StepIcon = item.icon;
                        return (
                          <div key={item.label} className="rounded-lg border border-line bg-bg-panel p-3">
                            <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                              <StepIcon className="h-3.5 w-3.5" />
                              {item.label}
                            </div>
                            <div className="mt-2 text-sm font-semibold text-ink-primary">{item.detail}</div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
  })();
}
