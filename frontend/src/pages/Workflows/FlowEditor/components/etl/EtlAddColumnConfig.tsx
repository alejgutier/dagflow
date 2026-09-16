import type { LucideIcon } from "lucide-react";
import {
  Calculator,
  Copy,
  Divide,
  Equal,
  Eye,
  Link2,
  Minus,
  PencilLine,
  Plus,
  SlidersHorizontal,
  X as Multiply,
} from "lucide-react";

import { StepFlow, StepFlowStep } from "../StepFlow";
import type { EtlTransformContext, EtlTransformOption } from "./EtlTransformContext";

interface EtlTransformSectionProps {
  ctx: EtlTransformContext;
}

const MODE_ICONS: Record<string, LucideIcon> = {
  literal: Equal,
  copy: Copy,
  concat: Link2,
  add: Plus,
  subtract: Minus,
  multiply: Multiply,
  divide: Divide,
};

const MODE_SYMBOLS: Record<string, string> = {
  add: "+",
  subtract: "−",
  multiply: "×",
  divide: "÷",
};

function literalType(value: string, tr: EtlTransformContext["tr"]): string {
  const normalized = value.trim().toLowerCase();
  if (!normalized) return tr("sin valor", "no value");
  if (["null", "none"].includes(normalized)) return "null";
  if (["true", "false"].includes(normalized)) return tr("booleano", "boolean");
  if (/^-?(?:\d+\.?\d*|\.\d+)$/.test(normalized)) return tr("número", "number");
  return tr("texto", "text");
}

export function EtlAddColumnConfig({ ctx }: EtlTransformSectionProps) {
  const {
    ADD_COLUMN_MODES,
    AlertTriangle,
    CheckCircle2,
    CheckSquare,
    Square,
    availableColumns,
    csvList,
    parseCsvList,
    renderColumnChecklist,
    renderColumnControl,
    setEtlCfg,
    state,
    tr,
    type,
  } = ctx;

  if (type !== "etl_add_column") return null;

  const mode = String(state.config.mode ?? "literal");
  const selectedConcatColumns = parseCsvList(csvList(state.config.columns));
  const selectedMode =
    ADD_COLUMN_MODES.find((item) => item.value === mode) ?? ADD_COLUMN_MODES[0];
  const rightKind = String(state.config.right_kind ?? "column");
  const arithmeticMode = ["add", "subtract", "multiply", "divide"].includes(mode);
  const outputName = String(state.config.name ?? "").trim();
  const sourceColumn = String(state.config.source ?? "").trim();
  const leftOperand = String(state.config.left ?? "").trim();
  const rightOperand = String(state.config.right ?? "").trim();
  const literalValue = String(state.config.value ?? "");
  const separator = String(state.config.separator ?? "");
  const previewConcatColumns = selectedConcatColumns.slice(0, 6);
  const hiddenConcatColumns = Math.max(0, selectedConcatColumns.length - previewConcatColumns.length);

  const missing: string[] = [];
  if (!outputName) missing.push(tr("nombre", "name"));
  if (mode === "literal" && !literalValue.trim()) missing.push(tr("valor", "value"));
  if (mode === "copy" && !sourceColumn) missing.push(tr("columna fuente", "source column"));
  if (mode === "concat" && !selectedConcatColumns.length) missing.push(tr("columnas", "columns"));
  if (arithmeticMode && !leftOperand) missing.push(tr("columna base", "base column"));
  if (arithmeticMode && !rightOperand) missing.push(tr("segundo operando", "second operand"));
  const operationReady = missing.length === 0;
  const stepLabel = tr("Paso", "Step");

  const previewOperand = (value: string, fallback: string, kind: "column" | "literal" = "column") => (
    <span
      className={`rounded-md border px-2.5 py-1 font-mono text-xs font-semibold ${
        value
          ? kind === "literal"
            ? "border-amber-300/70 bg-amber-50 text-amber-900 dark:border-amber-500/35 dark:bg-amber-500/10 dark:text-amber-100"
            : "border-sky-300/70 bg-sky-50 text-sky-900 dark:border-sky-500/35 dark:bg-sky-500/10 dark:text-sky-100"
          : "border-dashed border-line bg-bg-input text-ink-muted"
      }`}
    >
      {value || fallback}
    </span>
  );

  return (
    <StepFlow>
      <StepFlowStep
        step={1}
        stepLabel={stepLabel}
        icon={<PencilLine className="h-4 w-4" />}
        title={tr("Nombrar la columna de salida", "Name the output column")}
        description={tr(
          "Este será el nombre que recibirá el resultado de la operación.",
          "This is the name that will receive the operation result.",
        )}
      >
        <label className="label">{tr("Nueva columna", "New column")}</label>
        <input
          className="input-mono mt-1"
          value={String(state.config.name ?? "")}
          onChange={(event) => setEtlCfg("name", event.target.value)}
          placeholder="amount_adjusted"
        />
      </StepFlowStep>

      <StepFlowStep
        step={2}
        stepLabel={stepLabel}
        icon={<Calculator className="h-4 w-4" />}
        title={tr("Elegir la operación", "Choose the operation")}
        description={tr(
          "Selecciona cómo se calculará el valor de la nueva columna para cada fila.",
          "Choose how the new column value will be calculated for each row.",
        )}
      >
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {ADD_COLUMN_MODES.map((item: EtlTransformOption) => {
            const active = item.value === mode;
            const ModeIcon = MODE_ICONS[item.value] ?? Calculator;
            return (
              <button
                key={item.value}
                type="button"
                aria-pressed={active}
                className={`flex min-h-[70px] items-start gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors ${
                  active
                    ? "border-brand-500 bg-brand-500/10 text-ink-primary"
                    : "border-line bg-bg-input text-ink-secondary hover:border-brand-400/60 hover:bg-bg-hover"
                }`}
                onClick={() => setEtlCfg("mode", item.value)}
              >
                <span
                  className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md border ${
                    active
                      ? "border-brand-400/45 bg-brand-500/15 text-brand-700 dark:text-brand-200"
                      : "border-line bg-bg-panel text-ink-muted"
                  }`}
                >
                  <ModeIcon className="h-4 w-4" />
                </span>
                <span className="min-w-0">
                  <span className="block text-xs font-bold">
                    {tr(item.labelEs, item.labelEn)}
                  </span>
                  <span className="mt-0.5 block text-[11px] leading-4 text-ink-muted">
                    {tr(item.descriptionEs ?? "", item.descriptionEn ?? "")}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </StepFlowStep>

      <StepFlowStep
        step={3}
        stepLabel={stepLabel}
        icon={<SlidersHorizontal className="h-4 w-4" />}
        title={tr("Configurar los datos de la operación", "Configure the operation inputs")}
        description={tr(
          `Completa únicamente los valores necesarios para ${selectedMode ? tr(selectedMode.labelEs, selectedMode.labelEn).toLowerCase() : tr("la operación", "the operation")}.`,
          `Complete only the values required to ${selectedMode ? tr(selectedMode.labelEs, selectedMode.labelEn).toLowerCase() : "run the operation"}.`,
        )}
      >
        {mode === "literal" && (
          <div>
            <div className="flex items-center justify-between gap-2">
              <label className="label">{tr("Valor para todas las filas", "Value for every row")}</label>
              <span className="text-[10px] font-semibold uppercase text-ink-muted">
                {literalType(literalValue, tr)}
              </span>
            </div>
            <input
              className="input-mono mt-1"
              value={literalValue}
              onChange={(event) => setEtlCfg("value", event.target.value)}
              placeholder={tr("texto, número, true, false o null", "text, number, true, false or null")}
            />
          </div>
        )}

        {mode === "copy" && (
          <div>
            <label className="label">{tr("Columna que se copiará", "Column to copy")}</label>
            <div className="mt-1">
              {renderColumnControl(sourceColumn, (value) => setEtlCfg("source", value), "")}
            </div>
          </div>
        )}

        {mode === "concat" && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-ink-secondary">
                {selectedConcatColumns.length} {tr("columna(s) en orden", "column(s) in order")}
              </span>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setEtlCfg("columns", availableColumns)}
                >
                  <CheckSquare className="h-4 w-4" />
                  {tr("Todas", "All")}
                </button>
                <button type="button" className="btn-secondary" onClick={() => setEtlCfg("columns", [])}>
                  <Square className="h-4 w-4" />
                  {tr("Ninguna", "None")}
                </button>
              </div>
            </div>
            {renderColumnChecklist({
              columns: availableColumns,
              selected: selectedConcatColumns,
              onChange: (next) => setEtlCfg("columns", next),
            })}
            <div>
              <label className="label">{tr("Separador entre valores", "Separator between values")}</label>
              <input
                className="input mt-1 max-w-48"
                value={separator}
                onChange={(event) => setEtlCfg("separator", event.target.value)}
                placeholder="-"
              />
            </div>
          </div>
        )}

        {arithmeticMode && (
          <div className="grid grid-cols-1 items-end gap-3 lg:grid-cols-[minmax(0,1fr)_44px_minmax(0,1fr)]">
            <div className="min-w-0">
              <label className="label">{tr("Primera parte · columna base", "First part · base column")}</label>
              <div className="mt-1">
                {renderColumnControl(leftOperand, (value) => setEtlCfg("left", value), "")}
              </div>
            </div>
            <div
              className="flex h-10 w-10 items-center justify-center justify-self-center rounded-lg border border-brand-400/40 bg-brand-500/10 font-mono text-lg font-bold text-brand-700 dark:text-brand-200"
              aria-label={tr("Operador", "Operator")}
            >
              {MODE_SYMBOLS[mode]}
            </div>
            <div className="min-w-0 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="label">{tr("Segunda parte", "Second part")}</label>
                <div className="inline-flex rounded-md border border-line bg-bg-input p-0.5">
                  {(["column", "literal"] as const).map((kind) => (
                    <button
                      key={kind}
                      type="button"
                      aria-pressed={rightKind === kind}
                      className={`rounded px-2 py-1 text-[10px] font-semibold transition-colors ${
                        rightKind === kind
                          ? "bg-bg-panel text-ink-primary shadow-sm"
                          : "text-ink-muted hover:text-ink-secondary"
                      }`}
                      onClick={() => setEtlCfg("right_kind", kind)}
                    >
                      {kind === "column" ? tr("Columna", "Column") : tr("Valor", "Value")}
                    </button>
                  ))}
                </div>
              </div>
              {rightKind === "literal" ? (
                <input
                  className="input-mono"
                  value={rightOperand}
                  onChange={(event) => setEtlCfg("right", event.target.value)}
                  placeholder="1.19"
                />
              ) : (
                renderColumnControl(rightOperand, (value) => setEtlCfg("right", value), "")
              )}
            </div>
          </div>
        )}
      </StepFlowStep>

      <StepFlowStep
        step={4}
        stepLabel={stepLabel}
        icon={<Eye className="h-4 w-4" />}
        title={tr("Revisar la operación", "Review the operation")}
        description={tr(
          "Confirma visualmente qué columna se creará y cómo se calculará.",
          "Visually confirm which column will be created and how it will be calculated.",
        )}
      >
        <div
          className={`rounded-lg border p-3 ${
            operationReady
              ? "border-emerald-300/70 bg-emerald-50/70 dark:border-emerald-500/30 dark:bg-emerald-500/10"
              : "border-amber-300/80 bg-amber-50/70 dark:border-amber-500/30 dark:bg-amber-500/10"
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase text-ink-secondary">
              {tr("Vista previa de la expresión", "Expression preview")}
            </span>
            <span
              className={`inline-flex items-center gap-1 text-[10px] font-semibold ${
                operationReady ? "text-emerald-700 dark:text-emerald-200" : "text-amber-700 dark:text-amber-200"
              }`}
            >
              {operationReady ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />}
              {operationReady ? tr("Lista para ejecutar", "Ready to run") : tr("Configuración incompleta", "Incomplete setup")}
            </span>
          </div>
          <div className="mt-3 flex min-h-12 flex-wrap items-center gap-2 rounded-md border border-line/80 bg-bg-panel/80 px-3 py-2">
            {previewOperand(outputName, tr("nueva_columna", "new_column"))}
            <span className="font-mono text-sm font-bold text-ink-muted">=</span>
            {mode === "literal" && previewOperand(literalValue.trim(), tr("valor", "value"), "literal")}
            {mode === "copy" && previewOperand(sourceColumn, tr("columna fuente", "source column"))}
            {mode === "concat" && (
              <>
                <span className="font-mono text-xs font-semibold text-ink-secondary">concat(</span>
                {previewConcatColumns.length ? (
                  previewConcatColumns.map((column, index) => (
                    <span key={`${column}-${index}`} className="contents">
                      {index > 0 && <span className="font-mono text-xs text-ink-muted">,</span>}
                      {previewOperand(column, tr("columna", "column"))}
                    </span>
                  ))
                ) : (
                  previewOperand("", tr("selecciona columnas", "select columns"))
                )}
                {hiddenConcatColumns > 0 && (
                  <span className="rounded-md border border-line bg-bg-input px-2 py-1 text-[10px] font-semibold text-ink-muted">
                    +{hiddenConcatColumns} {tr("más", "more")}
                  </span>
                )}
                <span className="font-mono text-xs font-semibold text-ink-secondary">)</span>
                <span className="text-[10px] font-semibold text-ink-muted">
                  {tr("Separador", "Separator")}:
                </span>
                {previewOperand(separator, tr("vacío", "empty"), "literal")}
              </>
            )}
            {arithmeticMode && (
              <>
                {previewOperand(leftOperand, tr("columna base", "base column"))}
                <span className="font-mono text-base font-bold text-brand-700 dark:text-brand-200">
                  {MODE_SYMBOLS[mode]}
                </span>
                {previewOperand(
                  rightOperand,
                  rightKind === "literal" ? tr("valor", "value") : tr("columna", "column"),
                  rightKind === "literal" ? "literal" : "column",
                )}
              </>
            )}
          </div>
          {!operationReady && (
            <p className="mt-2 text-xs leading-5 text-amber-800 dark:text-amber-100">
              {tr("Falta completar", "Still required")}: {missing.join(", ")}.
            </p>
          )}
        </div>
      </StepFlowStep>
    </StepFlow>
  );
}
