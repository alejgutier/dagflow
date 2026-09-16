import { useTr } from "../../../../../lib/i18n";
import { Eye, ListFilter, ListPlus } from "lucide-react";

import { StepFlow, StepFlowStep } from "../StepFlow";
import type { EtlFilterRow, EtlTransformContext } from "./EtlTransformContext";

interface EtlTransformSectionProps {
  ctx: EtlTransformContext;
}

const NO_VALUE_OPERATORS = new Set(["is_null", "is_not_null"]);
const PREVIEW_RULE_LIMIT = 8;

export function EtlFilterRowsConfig({ ctx }: EtlTransformSectionProps) {
  const {
    AlertTriangle,
    CheckCircle2,
    FILTER_OPERATOR_OPTIONS,
    Plus,
    X,
    availableSchema,
    cleanFilterRows,
    filterRows,
    renderColumnControl,
    setEtlCfg,
    state,
    tr,
    type,
  } = ctx;

  if (type !== "etl_filter_rows") return null;

  const rows = filterRows(state.config.filters);
  const combine = String(state.config.combine ?? "and") === "or" ? "or" : "and";
  const activeRows = rows.filter((filter) => filter.column.trim());
  const completeRows = activeRows.filter(
    (filter) => NO_VALUE_OPERATORS.has(filter.op) || String(filter.value ?? "").trim(),
  );
  const incompleteRules = activeRows.length - completeRows.length;
  const filtersReady = completeRows.length > 0 && incompleteRules === 0;
  const visiblePreviewRows = activeRows.slice(0, PREVIEW_RULE_LIMIT);
  const hiddenPreviewRows = Math.max(0, activeRows.length - visiblePreviewRows.length);
  const stepLabel = tr("Paso", "Step");
  const joiner = combine === "or" ? "OR" : "AND";

  const setCombine = (value: "and" | "or") => setEtlCfg("combine", value);
  const operatorLabel = (op: string) => {
    const option = FILTER_OPERATOR_OPTIONS.find((item) => item.value === op);
    return option ? tr(option.labelEs, option.labelEn) : op;
  };
  const patchRule = (index: number, patch: Partial<EtlFilterRow>) => {
    setEtlCfg(
      "filters",
      cleanFilterRows(rows.map((row, rowIndex) => (rowIndex === index ? { ...row, ...patch } : row))),
    );
  };

  return (
    <StepFlow>
      <StepFlowStep
        step={1}
        stepLabel={stepLabel}
        icon={<ListFilter className="h-4 w-4" />}
        title={tr("Decidir cómo combinar las reglas", "Choose how rules are combined")}
        description={tr(
          "Define si una fila debe cumplir todas las condiciones o solamente una de ellas.",
          "Choose whether a row must match every condition or just one of them.",
        )}
      >
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {[
            {
              value: "and" as const,
              title: tr("Cumplir todas", "Match all"),
              hint: "AND",
              description: tr(
                "La fila continúa únicamente si todas las reglas son verdaderas.",
                "The row continues only when every rule is true.",
              ),
            },
            {
              value: "or" as const,
              title: tr("Cumplir cualquiera", "Match any"),
              hint: "OR",
              description: tr(
                "La fila continúa cuando al menos una regla es verdadera.",
                "The row continues when at least one rule is true.",
              ),
            },
          ].map((option) => {
            const selected = combine === option.value;
            return (
              <button
                key={option.value}
                type="button"
                aria-pressed={selected}
                className={`flex min-h-[86px] items-start gap-3 rounded-lg border p-3 text-left transition-colors ${
                  selected
                    ? "border-brand-500 bg-brand-500/10 text-ink-primary"
                    : "border-line bg-bg-input text-ink-secondary hover:border-brand-400/60 hover:bg-bg-hover"
                }`}
                onClick={() => setCombine(option.value)}
              >
                <span
                  className={`flex h-8 min-w-10 shrink-0 items-center justify-center rounded-md border px-2 font-mono text-xs font-bold ${
                    selected
                      ? "border-brand-400/45 bg-brand-500/15 text-brand-700 dark:text-brand-200"
                      : "border-line bg-bg-panel text-ink-muted"
                  }`}
                >
                  {option.hint}
                </span>
                <span className="min-w-0">
                  <span className="block text-xs font-bold">{option.title}</span>
                  <span className="mt-1 block text-[11px] leading-4 text-ink-muted">{option.description}</span>
                </span>
              </button>
            );
          })}
        </div>
      </StepFlowStep>

      <StepFlowStep
        step={2}
        stepLabel={stepLabel}
        icon={<ListPlus className="h-4 w-4" />}
        title={tr("Construir las reglas", "Build the rules")}
        description={tr(
          "Selecciona columna, condición y valor. Las reglas se evaluarán en el orden mostrado.",
          "Choose a column, condition, and value. Rules are evaluated in the order shown.",
        )}
      >
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-ink-secondary">
              {activeRows.length} {tr("regla(s) activa(s)", "active rule(s)")}
            </span>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setEtlCfg("filters", rows.concat({ column: "", op: "==", value: "" }))}
            >
              <Plus className="h-4 w-4" />
              {tr("Agregar regla", "Add rule")}
            </button>
          </div>

          {rows.map((filter, index) => {
            const dtype = filter.column ? availableSchema[filter.column] ?? "" : "";
            const valueDisabled = NO_VALUE_OPERATORS.has(filter.op);
            const ruleComplete = Boolean(
              filter.column.trim() && (valueDisabled || String(filter.value ?? "").trim()),
            );
            return (
              <div key={index} className="rounded-lg border border-line bg-bg-input p-3">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className={`inline-flex h-7 w-7 items-center justify-center rounded-md border font-mono text-[11px] font-bold ${
                        ruleComplete
                          ? "border-emerald-300/70 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200"
                          : "border-line bg-bg-panel text-ink-muted"
                      }`}
                    >
                      {index + 1}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-xs font-semibold text-ink-primary">
                        {tr("Regla", "Rule")} {index + 1}
                      </span>
                      <span className="block truncate font-mono text-[10px] text-ink-muted">
                        {filter.column
                          ? tr(`${filter.column} · ${operatorLabel(filter.op)}${
                              valueDisabled ? "" : tr(` · ${String(filter.value ?? "") || tr("sin valor", "no value")}`, `· ${String(filter.value ?? "") || tr("sin valor", "no value")}`)
                            }`, `${filter.column} ${operatorLabel(filter.op)}${valueDisabled ? "" : tr(` · ${String(filter.value ?? "") || tr("sin valor", "no value")}`, `· ${String(filter.value ?? "") || tr("sin valor", "no value")}`)}`)
                          : tr("Selecciona una columna", "Select a column")}
                      </span>
                    </span>
                  </div>
                  <button
                    type="button"
                    className="btn-secondary h-8 px-2"
                    onClick={() =>
                      setEtlCfg(
                        "filters",
                        cleanFilterRows(rows.filter((_, rowIndex) => rowIndex !== index)),
                      )
                    }
                    title={tr("Eliminar regla", "Delete rule")}
                    aria-label={tr(`${tr("Eliminar regla", "Delete rule")} ${index + 1}`, `${tr("Eliminar regla", "Delete rule")} ${index + 1}`)}
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1.15fr)_minmax(130px,0.8fr)_minmax(0,1fr)]">
                  <div className="min-w-0">
                    <div className="mb-1 text-[10px] font-bold uppercase text-ink-muted">
                      {tr("Columna", "Column")}
                    </div>
                    {renderColumnControl(filter.column, (value) => patchRule(index, { column: value }), "")}
                    {dtype && <div className="mt-1 font-mono text-[10px] text-ink-muted">{dtype}</div>}
                  </div>
                  <div className="min-w-0">
                    <div className="mb-1 text-[10px] font-bold uppercase text-ink-muted">
                      {tr("Condición", "Condition")}
                    </div>
                    <select
                      className="input"
                      value={filter.op}
                      onChange={(event) => patchRule(index, { op: event.target.value })}
                    >
                      {FILTER_OPERATOR_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {tr(option.labelEs, option.labelEn)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="min-w-0">
                    <div className="mb-1 text-[10px] font-bold uppercase text-ink-muted">
                      {valueDisabled ? tr("No requiere valor", "No value required") : tr("Valor", "Value")}
                    </div>
                    <input
                      className="input-mono"
                      value={String(filter.value ?? "")}
                      disabled={valueDisabled}
                      onChange={(event) => patchRule(index, { value: event.target.value })}
                      placeholder={
                        valueDisabled
                          ? tr("La condición es suficiente", "The condition is sufficient")
                          : filter.op === "in"
                            ? tr("valor1, valor2, valor3", "value1, value2, value3")
                            : tr("valor", "value")
                      }
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </StepFlowStep>

      <StepFlowStep
        step={3}
        stepLabel={stepLabel}
        icon={<Eye className="h-4 w-4" />}
        title={tr("Revisar el filtro", "Review the filter")}
        description={tr(
          "Lee la condición completa tal como será aplicada a cada fila del dataset.",
          "Read the complete condition exactly as it will be applied to each dataset row.",
        )}
      >
        <div
          className={`rounded-lg border p-3 ${
            filtersReady
              ? "border-emerald-300/70 bg-emerald-50/70 dark:border-emerald-500/30 dark:bg-emerald-500/10"
              : "border-amber-300/80 bg-amber-50/70 dark:border-amber-500/30 dark:bg-amber-500/10"
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase text-ink-secondary">
              {tr("Las filas continúan cuando", "Rows continue when")}
            </span>
            <span
              className={`inline-flex items-center gap-1 text-[10px] font-semibold ${
                filtersReady ? "text-emerald-700 dark:text-emerald-200" : "text-amber-700 dark:text-amber-200"
              }`}
            >
              {filtersReady ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />}
              {filtersReady ? tr("Filtro listo", "Filter ready") : tr("Filtro incompleto", "Incomplete filter")}
            </span>
          </div>
          <div className="mt-3 flex min-h-12 flex-wrap items-center gap-2 rounded-md border border-line/80 bg-bg-panel/80 px-3 py-2">
            {visiblePreviewRows.length ? (
              visiblePreviewRows.map((filter, index) => {
                const valueDisabled = NO_VALUE_OPERATORS.has(filter.op);
                return (
                  <span key={`${filter.column}-${index}`} className="contents">
                    {index > 0 && (
                      <span className="rounded-md border border-brand-300/60 bg-brand-50 px-2 py-1 font-mono text-[10px] font-bold text-brand-700 dark:border-brand-500/30 dark:bg-brand-500/10 dark:text-brand-200">
                        {joiner}
                      </span>
                    )}
                    <span className="rounded-md border border-sky-300/70 bg-sky-50 px-2 py-1 font-mono text-xs font-semibold text-sky-900 dark:border-sky-500/35 dark:bg-sky-500/10 dark:text-sky-100">
                      {filter.column}
                    </span>
                    <span className="text-xs font-semibold text-ink-secondary">{operatorLabel(filter.op)}</span>
                    {!valueDisabled && (
                      <span
                        className={`rounded-md border px-2 py-1 font-mono text-xs font-semibold ${
                          String(filter.value ?? "").trim()
                            ? "border-amber-300/70 bg-amber-50 text-amber-900 dark:border-amber-500/35 dark:bg-amber-500/10 dark:text-amber-100"
                            : "border-dashed border-line bg-bg-input text-ink-muted"
                        }`}
                      >
                        {String(filter.value ?? "").trim() || tr("valor", "value")}
                      </span>
                    )}
                  </span>
                );
              })
            ) : (
              <span className="text-xs text-ink-muted">
                {tr("Agrega y completa al menos una regla.", "Add and complete at least one rule.")}
              </span>
            )}
            {hiddenPreviewRows > 0 && (
              <span className="rounded-md border border-line bg-bg-input px-2 py-1 text-[10px] font-semibold text-ink-muted">
                +{hiddenPreviewRows} {tr("reglas más", "more rules")}
              </span>
            )}
          </div>
          {!filtersReady && activeRows.length > 0 && (
            <p className="mt-2 text-xs text-amber-800 dark:text-amber-100">
              {incompleteRules > 0
                ? tr(
                    `${incompleteRules} regla(s) todavía necesitan un valor.`,
                    `${incompleteRules} rule(s) still need a value.`,
                  )
                : tr("Completa una regla para continuar.", "Complete one rule to continue.")}
            </p>
          )}
        </div>
      </StepFlowStep>
    </StepFlow>
  );
}
