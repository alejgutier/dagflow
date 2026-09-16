import { useTr } from "../../../../../lib/i18n";
import { ArrowRight, Eye, KeyRound, ListPlus, Sigma } from "lucide-react";

import { aggregationAlias } from "../../nodeConfig/etlConfig";
import { StepFlow, StepFlowStep } from "../StepFlow";
import type { EtlAggregationRow, EtlNodeConfigContext } from "./EtlTransformContext";

interface EtlNodeFamilyProps {
  ctx: EtlNodeConfigContext;
}

const DEFAULT_AGGREGATIONS: EtlAggregationRow[] = [
  { column: "", op: "count", alias: "rows_count" },
];
const PREVIEW_AGGREGATION_LIMIT = 6;

export function EtlGroupByConfig({ ctx }: EtlNodeFamilyProps) {
  const {
    AGGREGATION_OPTIONS,
    AlertTriangle,
    CheckCircle2,
    CheckSquare,
    Plus,
    RefreshCw,
    Square,
    X,
    aggregationWarning,
    availableColumns,
    availableSchema,
    csvList,
    parseCsvList,
    patchAggregationRow,
    renderColumnChecklist,
    renderColumnControl,
    setEtlCfg,
    state,
    suggestedGroupAggregations,
    tr,
    type,
  } = ctx;

  if (type !== "etl_group_by") return null;

  const selectedKeys = parseCsvList(csvList(state.config.keys ?? state.config.by));
  const configuredAggregations = Array.isArray(state.config.aggregations)
    ? (state.config.aggregations as EtlAggregationRow[]).filter(
        (item): item is EtlAggregationRow => Boolean(item && typeof item === "object"),
      )
    : [];
  const aggregations = (configuredAggregations.length ? configuredAggregations : DEFAULT_AGGREGATIONS).map(
    (item) => ({
      column: String(item.column ?? ""),
      op: String(item.op ?? "count"),
      alias: String(item.alias ?? ""),
    }),
  );
  const completeAggregations = aggregations.filter(
    (item) => item.op.trim() && (item.op === "count" || item.column.trim()),
  );
  const incompleteAggregations = aggregations.length - completeAggregations.length;
  const groupByReady = selectedKeys.length > 0 && completeAggregations.length > 0 && incompleteAggregations === 0;
  const allColumnsSelected =
    availableColumns.length > 0 && availableColumns.every((column) => selectedKeys.includes(column));
  const hasRowCount = aggregations.some((item) => item.op === "count" && !item.column.trim());
  const visibleAggregations = completeAggregations.slice(0, PREVIEW_AGGREGATION_LIMIT);
  const hiddenAggregations = Math.max(0, completeAggregations.length - visibleAggregations.length);
  const stepLabel = tr("Paso", "Step");

  const operationLabel = (op: string) => {
    const option = AGGREGATION_OPTIONS.find((item) => item.value === op);
    return option ? tr(option.labelEs, option.labelEn) : op;
  };
  const outputAlias = (aggregation: EtlAggregationRow) =>
    String(aggregation.alias ?? "").trim() || aggregationAlias(aggregation.column, aggregation.op);
  const aggregationExpression = (aggregation: EtlAggregationRow) => {
    if (aggregation.op === "count" && !aggregation.column.trim()) {
      return tr("Contar filas (*)", "Count rows (*)");
    }
    return `${operationLabel(aggregation.op)} (${aggregation.column})`;
  };

  return (
    <StepFlow>
      <StepFlowStep
        step={1}
        stepLabel={stepLabel}
        icon={<KeyRound className="h-4 w-4" />}
        title={tr("Elegir las llaves de agrupación", "Choose grouping keys")}
        description={tr(
          "Cada combinación única de estas columnas producirá una fila en el resultado.",
          "Each unique combination of these columns will produce one result row.",
        )}
      >
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="rounded-md border border-line bg-bg-input px-2 py-1 text-xs font-semibold text-ink-secondary">
              {selectedKeys.length} {tr("llave(s) seleccionada(s)", "selected key(s)")}
            </span>
            <button
              type="button"
              className="btn-secondary"
              disabled={!availableColumns.length}
              onClick={() => setEtlCfg("keys", allColumnsSelected ? [] : availableColumns)}
            >
              {allColumnsSelected ? <Square className="h-4 w-4" /> : <CheckSquare className="h-4 w-4" />}
              {allColumnsSelected ? tr("Deseleccionar todas", "Clear all") : tr("Seleccionar todas", "Select all")}
            </button>
          </div>
          {renderColumnChecklist({
            columns: availableColumns,
            selected: selectedKeys,
            onChange: (next) => setEtlCfg("keys", next),
            schema: availableSchema,
            emptyMessage: tr(
              "Conecta un dataset para detectar sus columnas.",
              "Connect a dataset to detect its columns.",
            ),
          })}
        </div>
      </StepFlowStep>

      <StepFlowStep
        step={2}
        stepLabel={stepLabel}
        icon={<ListPlus className="h-4 w-4" />}
        title={tr("Definir los cálculos", "Define calculations")}
        description={tr(
          "Indica qué resumen calcular dentro de cada grupo y cómo se llamará la columna resultante.",
          "Choose which summary to calculate within each group and name the resulting column.",
        )}
      >
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-ink-secondary">
              {aggregations.length} {tr("cálculo(s)", "calculation(s)")}
            </span>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="btn-secondary"
                disabled={!availableColumns.length}
                onClick={() => setEtlCfg("aggregations", suggestedGroupAggregations(availableColumns, availableSchema))}
              >
                <RefreshCw className="h-4 w-4" />
                {tr("Sugerir", "Suggest")}
              </button>
              <button
                type="button"
                className="btn-secondary"
                disabled={hasRowCount}
                onClick={() =>
                  setEtlCfg("aggregations", aggregations.concat({ column: "", op: "count", alias: "rows_count" }))
                }
              >
                <Sigma className="h-4 w-4" />
                {tr("Contar filas", "Count rows")}
              </button>
              <button
                type="button"
                className="btn-secondary"
                onClick={() =>
                  setEtlCfg("aggregations", aggregations.concat({ column: "", op: "sum", alias: "" }))
                }
              >
                <Plus className="h-4 w-4" />
                {tr("Agregar cálculo", "Add calculation")}
              </button>
            </div>
          </div>

          {aggregations.map((aggregation, index) => {
            const dtype = aggregation.column ? availableSchema[aggregation.column] : "";
            const warning = aggregationWarning(dtype, aggregation.op, aggregation.column, tr);
            const aggregationComplete = Boolean(
              aggregation.op.trim() && (aggregation.op === "count" || aggregation.column.trim()),
            );
            return (
              <div key={index} className="rounded-lg border border-line bg-bg-input p-3">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className={`inline-flex h-7 w-7 items-center justify-center rounded-md border font-mono text-[11px] font-bold ${
                        aggregationComplete
                          ? "border-emerald-300/70 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200"
                          : "border-line bg-bg-panel text-ink-muted"
                      }`}
                    >
                      {index + 1}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-xs font-semibold text-ink-primary">
                        {tr("Cálculo", "Calculation")} {index + 1}
                      </span>
                      <span className="block truncate font-mono text-[10px] text-ink-muted">
                        {aggregationComplete
                          ? `${outputAlias(aggregation)} = ${aggregationExpression(aggregation)}`
                          : tr("Selecciona una columna y un cálculo", "Select a column and calculation")}
                      </span>
                    </span>
                  </div>
                  <button
                    type="button"
                    className="btn-secondary h-8 px-2"
                    onClick={() => setEtlCfg("aggregations", aggregations.filter((_, rowIndex) => rowIndex !== index))}
                    title={tr("Eliminar cálculo", "Delete calculation")}
                    aria-label={tr(`${tr("Eliminar cálculo", "Delete calculation")} ${index + 1}`, `${tr("Eliminar cálculo", "Delete calculation")} ${index + 1}`)}
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1.1fr)_minmax(130px,0.75fr)_minmax(0,1fr)]">
                  <div className="min-w-0">
                    <div className="mb-1 text-[10px] font-bold uppercase text-ink-muted">
                      {tr("Columna a resumir", "Column to summarize")}
                    </div>
                    {renderColumnControl(
                      aggregation.column,
                      (value) =>
                        setEtlCfg("aggregations", patchAggregationRow(aggregations, index, { column: value })),
                      aggregation.op === "count" ? tr("Opcional para contar filas", "Optional for row count") : "",
                    )}
                    {aggregation.op === "count" && !aggregation.column && (
                      <p className="mt-1 text-[10px] leading-4 text-ink-muted">
                        {tr("Vacío significa contar todas las filas del grupo.", "Blank means count every row in the group.")}
                      </p>
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="mb-1 text-[10px] font-bold uppercase text-ink-muted">
                      {tr("Cálculo", "Calculation")}
                    </div>
                    <select
                      className="input"
                      value={aggregation.op}
                      onChange={(event) =>
                        setEtlCfg(
                          "aggregations",
                          patchAggregationRow(aggregations, index, { op: event.target.value }),
                        )
                      }
                    >
                      {AGGREGATION_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {tr(option.labelEs, option.labelEn)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="min-w-0">
                    <div className="mb-1 text-[10px] font-bold uppercase text-ink-muted">
                      {tr("Nombre de salida", "Output name")}
                    </div>
                    <input
                      className="input-mono"
                      value={String(aggregation.alias ?? "")}
                      onChange={(event) =>
                        setEtlCfg(
                          "aggregations",
                          patchAggregationRow(aggregations, index, { alias: event.target.value }),
                        )
                      }
                      placeholder={aggregationAlias(aggregation.column, aggregation.op)}
                    />
                  </div>
                </div>

                {aggregation.column && (
                  <div
                    className={
                      warning
                        ? "mt-2 rounded-md border border-amber-300/70 bg-amber-50 px-2 py-1 text-[11px] leading-4 text-amber-700 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200"
                        : "mt-2 pl-1 font-mono text-[10px] text-ink-muted"
                    }
                  >
                    {warning || `${aggregation.column}: ${dtype || "Unknown"}`}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </StepFlowStep>

      <StepFlowStep
        step={3}
        stepLabel={stepLabel}
        icon={<Eye className="h-4 w-4" />}
        title={tr("Revisar el resultado", "Review the result")}
        description={tr(
          "Confirma la granularidad final y las columnas calculadas antes de ejecutar.",
          "Confirm the final granularity and calculated columns before running.",
        )}
      >
        <div
          className={`rounded-lg border p-3 ${
            groupByReady
              ? "border-emerald-300/70 bg-emerald-50/70 dark:border-emerald-500/30 dark:bg-emerald-500/10"
              : "border-amber-300/80 bg-amber-50/70 dark:border-amber-500/30 dark:bg-amber-500/10"
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase text-ink-secondary">
              {tr("Vista previa de la agrupación", "Grouping preview")}
            </span>
            <span
              className={`inline-flex items-center gap-1 text-[10px] font-semibold ${
                groupByReady ? "text-emerald-700 dark:text-emerald-200" : "text-amber-700 dark:text-amber-200"
              }`}
            >
              {groupByReady ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />}
              {groupByReady
                ? tr("Configuración lista", "Configuration ready")
                : tr("Configuración incompleta", "Incomplete configuration")}
            </span>
          </div>

          <div className="mt-3 grid gap-3 xl:grid-cols-[minmax(0,0.85fr)_auto_minmax(0,1.15fr)] xl:items-center">
            <div className="rounded-md border border-line/80 bg-bg-panel/80 p-3">
              <div className="text-[10px] font-bold uppercase text-ink-muted">
                {tr("Una fila por", "One row per")}
              </div>
              <div className="mt-2 flex min-h-8 flex-wrap items-center gap-1.5">
                {selectedKeys.length ? (
                  selectedKeys.map((column) => (
                    <span
                      key={column}
                      className="rounded-md border border-sky-300/70 bg-sky-50 px-2 py-1 font-mono text-xs font-semibold text-sky-900 dark:border-sky-500/35 dark:bg-sky-500/10 dark:text-sky-100"
                    >
                      {column}
                    </span>
                  ))
                ) : (
                  <span className="text-xs text-ink-muted">
                    {tr("Selecciona al menos una llave.", "Select at least one key.")}
                  </span>
                )}
              </div>
            </div>

            <ArrowRight className="hidden h-5 w-5 text-ink-muted xl:block" />

            <div className="rounded-md border border-line/80 bg-bg-panel/80 p-3">
              <div className="text-[10px] font-bold uppercase text-ink-muted">
                {tr("Columnas calculadas", "Calculated columns")}
              </div>
              <div className="mt-2 flex min-h-8 flex-wrap items-center gap-1.5">
                {visibleAggregations.length ? (
                  visibleAggregations.map((aggregation, index) => (
                    <span
                      key={`${outputAlias(aggregation)}-${index}`}
                      className="rounded-md border border-amber-300/70 bg-amber-50 px-2 py-1 font-mono text-[11px] font-semibold text-amber-900 dark:border-amber-500/35 dark:bg-amber-500/10 dark:text-amber-100"
                      title={aggregationExpression(aggregation)}
                    >
                      {outputAlias(aggregation)}
                    </span>
                  ))
                ) : (
                  <span className="text-xs text-ink-muted">
                    {tr("Agrega al menos un cálculo completo.", "Add at least one complete calculation.")}
                  </span>
                )}
                {hiddenAggregations > 0 && (
                  <span className="rounded-md border border-line bg-bg-input px-2 py-1 text-[10px] font-semibold text-ink-muted">
                    +{hiddenAggregations} {tr("columnas más", "more columns")}
                  </span>
                )}
              </div>
            </div>
          </div>

          {!groupByReady && (
            <p className="mt-2 text-xs text-amber-800 dark:text-amber-100">
              {!selectedKeys.length
                ? tr("Selecciona las llaves que definirán cada grupo.", "Select the keys that define each group.")
                : incompleteAggregations > 0
                  ? tr(
                      `${incompleteAggregations} cálculo(s) todavía necesitan una columna.`,
                      `${incompleteAggregations} calculation(s) still need a column.`,
                    )
                  : tr("Agrega al menos un cálculo.", "Add at least one calculation.")}
            </p>
          )}
        </div>
      </StepFlowStep>
    </StepFlow>
  );
}
