import { useTr } from "../../../../../lib/i18n";
import type { EtlNodeConfigContext } from "./EtlTransformContext";

interface EtlNodeFamilyProps {
  ctx: EtlNodeConfigContext;
}

export function EtlDatasetComparisonConfig({ ctx }: EtlNodeFamilyProps) {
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

  if (!(type === "etl_dataset_comparison")) return null;

  return (
              <div className="space-y-4">
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  {renderEtlDatasetSelect(tr("Dataset izquierdo", "Left dataset"), "left_path", "left_node_key", undefined, 0)}
                  {renderEtlDatasetSelect(tr("Dataset derecho", "Right dataset"), "right_path", "right_node_key", undefined, 1)}
                </div>
                {(() => {
                  const leftSchemaObj = schemaForDataset("left_path", "left_node_key", 0);
                  const rightSchemaObj = schemaForDataset("right_path", "right_node_key", 1);
                  const leftColumns = leftSchemaObj?.columns ?? [];
                  const rightColumns = rightSchemaObj?.columns ?? [];
                  const leftSchema = leftSchemaObj?.schema ?? {};
                  const rightSchema = rightSchemaObj?.schema ?? {};
                  const common = leftColumns.filter((column: any) => rightColumns.includes(column));
                  const commonMap = common.reduce((acc: any, column: any) => ({ ...acc, [column]: column }), {} as Record<string, string>);
                  const suggestedKeys = suggestJoinKeyRows(leftColumns, rightColumns);
                  const suggestedKeyMap = entriesToMapping(suggestedKeys);
                  const suggestedKeyLeft = new Set(suggestedKeys.map((item: any) => item.left));
                    const suggestedCompareRows = suggestComparableColumnRows(leftColumns, rightColumns, suggestedKeyLeft);
                    const suggestedCompareMap = entriesToMapping(suggestedCompareRows);
                    const incompatibleRows = suggestedCompareRows.filter((item: any) =>
                      !compatibleDtypes(leftSchema[item.left], rightSchema[item.right]),
                    );
                    const configuredKeys = mappingEntries(state.config.key_map).filter((item: any) => item.left && item.right);
                    const configuredColumns = mappingEntries(state.config.column_map).filter((item: any) => item.left && item.right);
                    const readiness = [
                      {
                        label: tr("Datasets", "Datasets"),
                        ok: leftColumns.length > 0 && rightColumns.length > 0,
                        detail: `${leftColumns.length} left · ${rightColumns.length} right`,
                      },
                      {
                        label: tr("Llaves", "Keys"),
                        ok: configuredKeys.length > 0 || suggestedKeys.length > 0,
                        detail: configuredKeys.length
                          ? `${configuredKeys.length} ${tr("configurada(s)", "configured")}`
                          : `${suggestedKeys.length} ${tr("sugerida(s)", "suggested")}`,
                      },
                      {
                        label: tr("Campos", "Fields"),
                        ok: configuredColumns.length > 0 || suggestedCompareRows.length > 0,
                        detail: configuredColumns.length
                          ? `${configuredColumns.length} ${tr("mapeado(s)", "mapped")}`
                          : `${suggestedCompareRows.length} ${tr("sugerido(s)", "suggested")}`,
                      },
                    ];
                    return (
                      <div className="space-y-3 rounded-lg border border-line bg-bg-hover/20 p-3">
                        <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
                          {readiness.map((item: any) => (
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
                              <div className="mt-1 font-mono text-[11px] opacity-85">{item.detail}</div>
                            </div>
                          ))}
                        </div>
                        <div className="flex flex-wrap gap-2">
                        <span className="mr-auto text-xs font-semibold text-ink-secondary">
                          {common.length} {tr("comunes", "common")} · {suggestedKeys.length} {tr("llave(s) sugeridas", "suggested key(s)")} · {suggestedCompareRows.length} {tr("campo(s)", "field(s)")}
                        </span>
                        <button
                          type="button"
                          className="btn-secondary"
                          disabled={!suggestedKeys.length}
                          onClick={() => {
                            setEtlCfgMany({ key_map: suggestedKeyMap, column_map: suggestedCompareMap });
                          }}
                        >
                          <RefreshCw className="h-4 w-4" />
                          {tr("Wizard completo", "Complete wizard")}
                        </button>
                        <button type="button" className="btn-secondary" disabled={!suggestedKeys.length} onClick={() => setEtlCfg("key_map", suggestedKeyMap)}>
                          <KeyRound className="h-4 w-4" />
                          {tr("Sugerir llaves", "Suggest keys")}
                        </button>
                        <button type="button" className="btn-secondary" disabled={!common.length} onClick={() => setEtlCfg("column_map", commonMap)}>
                          <ListTree className="h-4 w-4" />
                          {tr("Mapear comunes", "Map common")}
                        </button>
                      </div>
                      <div className="grid grid-cols-1 gap-2 text-xs md:grid-cols-3">
                        <div className="rounded-md border border-line bg-bg-input px-2 py-2">
                          <div className="font-semibold text-ink-primary">{tr("Llaves sugeridas", "Suggested keys")}</div>
                          <div className="mt-1 text-ink-muted">
                            {suggestedKeys.length
                              ? suggestedKeys.slice(0, 3).map((item: any) => `${item.left} → ${item.right}`).join(", ")
                              : tr("No hay llaves evidentes.", "No obvious keys.")}
                          </div>
                        </div>
                        <div className="rounded-md border border-line bg-bg-input px-2 py-2">
                          <div className="font-semibold text-ink-primary">{tr("Campos comparables", "Comparable fields")}</div>
                          <div className="mt-1 text-ink-muted">
                            {Object.keys(suggestedCompareMap).length
                              ? tr(`${Object.keys(suggestedCompareMap).length} ${tr("campo(s) sin contar llaves", "field(s) excluding keys")}`, `${Object.keys(suggestedCompareMap).length} ${tr("campo(s) sin contar llaves", "field(s) excluding keys")}`)
                              : tr("Mapea campos manualmente si los nombres difieren.", "Map fields manually if names differ.")}
                          </div>
                        </div>
                        <div className={incompatibleRows.length ? "rounded-md border border-amber-300 bg-amber-50 px-2 py-2 text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200" : "rounded-md border border-line bg-bg-input px-2 py-2"}>
                          <div className="font-semibold text-ink-primary">{tr("Compatibilidad", "Compatibility")}</div>
                          <div className="mt-1 text-ink-muted">
                            {incompatibleRows.length
                              ? tr(`${incompatibleRows.length} ${tr("tipo(s) a revisar", "type(s) to review")}`, `${incompatibleRows.length} ${tr("tipo(s) a revisar", "type(s) to review")}`)
                              : tr("Tipos compatibles para la sugerencia.", "Suggested types are compatible.")}
                          </div>
                        </div>
                      </div>
                      {suggestedCompareRows.length > 0 && (
                        <div className="max-h-36 overflow-auto rounded-md border border-line bg-bg-input">
                          <table className="min-w-full text-left text-[11px]">
                            <thead className="sticky top-0 bg-bg-panel text-[10px] uppercase tracking-wider text-ink-muted">
                              <tr>
                                <th className="px-2 py-1.5">{tr("Izquierda", "Left")}</th>
                                <th className="px-2 py-1.5">{tr("Derecha", "Right")}</th>
                                <th className="px-2 py-1.5">{tr("Tipo", "Type")}</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-line">
                              {suggestedCompareRows.slice(0, 12).map((item: any) => {
                                const ok = compatibleDtypes(leftSchema[item.left], rightSchema[item.right]);
                                return (
                                  <tr key={`${item.left}-${item.right}`}>
                                    <td className="px-2 py-1.5 font-mono text-ink-primary">{item.left}</td>
                                    <td className="px-2 py-1.5 font-mono text-ink-primary">{item.right}</td>
                                    <td className={ok ? "px-2 py-1.5 font-mono text-ink-muted" : "px-2 py-1.5 font-mono text-amber-600 dark:text-amber-300"}>
                                      {leftSchema[item.left] ?? "Unknown"} / {rightSchema[item.right] ?? "Unknown"}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  );
                })()}
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    <div>
                      <label className="label">{tr("Llaves izquierda → derecha", "Keys left → right")}</label>
                      <div className="mt-1 space-y-2">
                        {mappingEntries(state.config.key_map).map((item: any, index: any, rows: any) => (
                          <div key={index} className="grid grid-cols-[1fr_1fr_auto] gap-2">
                            {renderColumnControl(
                              item.left,
                              (value: any) => setEtlCfg("key_map", entriesToMapping(rows.map((row: any, rowIndex: any) => rowIndex === index ? { ...row, left: value } : row))),
                              "",
                              columnsForDataset("left_path", "left_node_key", 0),
                            )}
                            {renderColumnControl(
                              item.right,
                              (value: any) => setEtlCfg("key_map", entriesToMapping(rows.map((row: any, rowIndex: any) => rowIndex === index ? { ...row, right: value } : row))),
                              "",
                              columnsForDataset("right_path", "right_node_key", 1),
                            )}
                            <button type="button" className="btn-secondary px-2" onClick={() => setEtlCfg("key_map", entriesToMapping(rows.filter((_: any, rowIndex: any) => rowIndex !== index)))}>
                              <X className="h-4 w-4" />
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                    <div>
                      <label className="label">{tr("Columnas a comparar", "Columns to compare")}</label>
                      <div className="mt-1 space-y-2">
                        {mappingEntries(state.config.column_map).map((item: any, index: any, rows: any) => (
                          <div key={index} className="grid grid-cols-[1fr_1fr_auto] gap-2">
                            {renderColumnControl(
                              item.left,
                              (value: any) => setEtlCfg("column_map", entriesToMapping(rows.map((row: any, rowIndex: any) => rowIndex === index ? { ...row, left: value } : row))),
                              "",
                              columnsForDataset("left_path", "left_node_key", 0),
                            )}
                            {renderColumnControl(
                              item.right,
                              (value: any) => setEtlCfg("column_map", entriesToMapping(rows.map((row: any, rowIndex: any) => rowIndex === index ? { ...row, right: value } : row))),
                              "",
                              columnsForDataset("right_path", "right_node_key", 1),
                            )}
                            <button type="button" className="btn-secondary px-2" onClick={() => setEtlCfg("column_map", entriesToMapping(rows.filter((_: any, rowIndex: any) => rowIndex !== index)))}>
                              <X className="h-4 w-4" />
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    <div>
                      <label className="label">{tr("Tolerancia numérica", "Numeric tolerance")}</label>
                      <input
                        className="input mt-1"
                        type="number"
                        min={0}
                        step="0.0001"
                        value={Number(state.config.numeric_tolerance ?? 0)}
                        onChange={(e: any) => setEtlCfg("numeric_tolerance", Number(e.target.value))}
                      />
                    </div>
                    <div className="space-y-2 rounded-lg border border-line bg-bg-hover/20 p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                          {tr("Normalización de valores", "Value normalization")}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            className="btn-secondary h-7 px-2 text-[10px]"
                            onClick={() => setEtlCfgMany({ ignore_case: false, trim_strings: false, null_equals_null: true, numeric_tolerance: 0 })}
                          >
                            {tr("Estricto", "Strict")}
                          </button>
                          <button
                            type="button"
                            className="btn-secondary h-7 px-2 text-[10px]"
                            onClick={() => setEtlCfgMany({ ignore_case: true, trim_strings: true, null_equals_null: true, numeric_tolerance: Number(state.config.numeric_tolerance ?? 0) })}
                          >
                            {tr("Texto flexible", "Flexible text")}
                          </button>
                          <button
                            type="button"
                            className="btn-secondary h-7 px-2 text-[10px]"
                            onClick={() => setEtlCfgMany({ ignore_case: true, trim_strings: true, null_equals_null: true, numeric_tolerance: 0.01 })}
                          >
                            {tr("Numérico tolerante", "Numeric tolerant")}
                          </button>
                        </div>
                      </div>
                      {DATASET_COMPARISON_TOGGLES.map((option: any) => (
                        <label key={option.key} className="flex items-center gap-2 text-sm text-ink-primary">
                          <input
                            type="checkbox"
                            checked={Boolean(state.config[option.key])}
                            onChange={(e: any) => setEtlCfg(option.key, e.target.checked)}
                          />
                          {tr(option.labelEs, option.labelEn)}
                        </label>
                      ))}
                    </div>
                  </div>
              </div>
  );
}
