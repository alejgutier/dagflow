import { T, useTr } from "../../../../lib/i18n";
import { APP_TIME_ZONE } from "../../../../lib/workflowParameters";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowDownAZ,
  ArrowUpAZ,
  BarChart3,
  CheckCircle2,
  Download,
  GitBranch,
  Search,
} from "lucide-react";

import { PreviewDataTable } from "./PreviewDataTable";
import { QualityLzReportPreview, type QualityLzReport } from "./QualityLzReportPreview";
import {
  filterPreviewRows,
  previewCellValue,
  sortPreviewRows,
  type PreviewColumnFilters,
  type PreviewSort,
} from "../previewTable";

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function metricValue(key: string, value: unknown): string {
  const numericValue = numericMetric(value);
  if (numericValue !== null) {
    const lower = key.toLowerCase();
    if (lower.includes("rate") || lower.includes("ratio") || lower === "auc" || lower === "gini" || lower === "ks" || lower === "precision" || lower === "recall" || lower === "f1_score" || lower === "accuracy") {
      return numericValue.toFixed(4);
    }
    if (Math.abs(numericValue) >= 1000) {
      return numericValue.toLocaleString("es-CO", {
        maximumFractionDigits: Number.isInteger(numericValue) ? 0 : 2,
      });
    }
    return numericValue.toFixed(Number.isInteger(numericValue) ? 0 : 2);
  }
  if (typeof value === "boolean") return value ? "Sí" : "No";
  if (value === null || value === undefined || value === "") return "NULL";
  return String(value);
}

function rowsFromRecord(record: Record<string, unknown>, keyName: string, valueName: string) {
  return Object.entries(record).map(([key, value]) => ({ [keyName]: key, [valueName]: value }));
}

function rowsFromList(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isPlainRecord) as Record<string, unknown>[];
}

function columnsFromRows(rows: Record<string, unknown>[]) {
  const seen = new Set<string>();
  rows.forEach((row) => Object.keys(row).forEach((key) => seen.add(key)));
  return Array.from(seen);
}

function reportSectionLabel(key: string): string {
  const labels: Record<string, string> = {
    columns: "Columnas",
    profile_columns: "Perfil por columna",
    missing_by_column: "Faltantes por columna",
    quality_trend: "Tendencia de calidad",
    period_trend: "Tendencia PSI",
    differences: "Diferencias por campo",
    differences_by_column: "Diferencias por columna",
    missing_records: "Registros faltantes",
    metrics_by_period: "Métricas por período",
    metrics_by_segment: "Métricas por segmento",
    metrics_by_segment_breakdown: "Desagregación por segmento",
    metrics_by_segment_cascade: "Cascada por segmento",
    metrics_by_period_segment: "Métricas por período y segmento",
    metrics_by_period_segment_breakdown: "Desagregación por período y segmento",
    metrics_by_period_segment_cascade: "Cascada por período y segmento",
  };
  return labels[key] ?? key.replace(/_/g, " ");
}

function reportSections(report: unknown): Array<{ key: string; title: string; rows: Record<string, unknown>[] }> {
  if (!isPlainRecord(report)) return [];
  const sections: Array<{ key: string; title: string; rows: Record<string, unknown>[] }> = [];
  const pushList = (key: string) => {
    if (!Array.isArray(report[key]) || !(report[key] as unknown[]).some(isPlainRecord)) return;
    const rows = rowsFromList(report[key]);
    if (rows.length) sections.push({ key, title: reportSectionLabel(key), rows });
  };
  pushList("profile_columns");
  pushList("missing_by_column");
  pushList("quality_trend");
  pushList("columns");
  pushList("differences");
  if (isPlainRecord(report.differences_by_column)) {
    const rows = rowsFromRecord(report.differences_by_column, "column", "differences");
    if (rows.length) sections.push({ key: "differences_by_column", title: reportSectionLabel("differences_by_column"), rows });
  }
  if (isPlainRecord(report.missing_records)) {
    const rows = Object.entries(report.missing_records).flatMap(([side, values]) =>
      Array.isArray(values) ? values.map((key) => ({ side, key })) : [],
    );
    if (rows.length) sections.push({ key: "missing_records", title: reportSectionLabel("missing_records"), rows });
  }
  pushList("metrics_by_period");
  pushList("metrics_by_segment_cascade");
  pushList("metrics_by_segment_breakdown");
  pushList("metrics_by_segment");
  pushList("metrics_by_period_segment_cascade");
  pushList("metrics_by_period_segment_breakdown");
  pushList("metrics_by_period_segment");
  return sections;
}

function isBacktestingReport(report: Record<string, unknown>) {
  return (
    isPlainRecord(report.summary) &&
    (
      isPlainRecord(report.confusion_matrix) ||
      Array.isArray(report.metrics_by_period) ||
      Array.isArray(report.metrics_by_segment) ||
      Array.isArray(report.metrics_by_period_segment)
    )
  );
}

function segmentOptionKey(value: unknown): string {
  return previewCellValue(value) || "__empty_segment__";
}

function segmentOptionLabel(value: unknown): string {
  return previewCellValue(value) || "Sin segmento";
}

function withoutNestedMetricValues(row: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(row).filter(([, value]) => !isPlainRecord(value) && !Array.isArray(value)),
  );
}

function flattenBacktestingMetricRow(row: Record<string, unknown>): Record<string, unknown> {
  const confusion = isPlainRecord(row.confusion_matrix) ? row.confusion_matrix : {};
  const flat = withoutNestedMetricValues(row);
  return {
    ...flat,
    tp: confusion.tp,
    fp: confusion.fp,
    tn: confusion.tn,
    fn: confusion.fn,
  };
}

function backtestingPeriodKey(row: Record<string, unknown>) {
  return backtestingPeriodValue(row) || "__empty_period__";
}

function backtestingPeriodValue(row: Record<string, unknown>) {
  for (const column of BACKTESTING_PERIOD_COLUMNS) {
    const value = previewCellValue(row[column]).trim();
    if (value) return value;
  }
  return "";
}

function backtestingHasPeriodValue(row: Record<string, unknown>) {
  return Boolean(backtestingPeriodValue(row));
}

function backtestingTableColumns(rows: Record<string, unknown>[]) {
  const preferred = [
    "group",
    "period",
    "periodo",
    "fecha",
    "date",
    "rows",
    "auc",
    "gini",
    "ks",
    "precision",
    "recall",
    "f1_score",
    "accuracy",
    "positive_rate",
    "negative_rate",
    "engine",
    "tp",
    "fp",
    "tn",
    "fn",
  ];
  const seen = new Set(rows.flatMap((row) => Object.keys(row)));
  return [
    ...preferred.filter((column) => seen.has(column) && !BACKTESTING_TABLE_EXCLUDED_COLUMNS.has(column)),
    ...Array.from(seen)
      .filter((column) => !preferred.includes(column) && !BACKTESTING_TABLE_EXCLUDED_COLUMNS.has(column))
      .sort((left, right) => left.localeCompare(right)),
  ];
}

function numericMetric(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function metricProgressWidth(value: unknown, scale = 1) {
  const number = numericMetric(value);
  if (number === null) return "0%";
  return `${Math.max(0, Math.min(100, (number / scale) * 100))}%`;
}

function metricToneClass(key: string, value: unknown) {
  const number = numericMetric(value);
  const lower = key.toLowerCase();
  if (number === null) return "border-line bg-bg-hover/25";
  const strongGood =
    lower === "auc" ||
    lower === "precision" ||
    lower === "recall" ||
    lower === "f1_score" ||
    lower === "accuracy";
  if (strongGood) {
    if (number >= 0.8) return "border-emerald-300 bg-emerald-50 dark:border-emerald-500/30 dark:bg-emerald-500/10";
    if (number >= 0.65) return "border-amber-300 bg-amber-50 dark:border-amber-500/30 dark:bg-amber-500/10";
    return "border-rose-300 bg-rose-50 dark:border-rose-500/30 dark:bg-rose-500/10";
  }
  if (lower === "gini") {
    if (number >= 0.6) return "border-emerald-300 bg-emerald-50 dark:border-emerald-500/30 dark:bg-emerald-500/10";
    if (number >= 0.35) return "border-amber-300 bg-amber-50 dark:border-amber-500/30 dark:bg-amber-500/10";
    return "border-rose-300 bg-rose-50 dark:border-rose-500/30 dark:bg-rose-500/10";
  }
  if (lower === "ks") {
    if (number >= 0.45) return "border-emerald-300 bg-emerald-50 dark:border-emerald-500/30 dark:bg-emerald-500/10";
    if (number >= 0.25) return "border-amber-300 bg-amber-50 dark:border-amber-500/30 dark:bg-amber-500/10";
    return "border-rose-300 bg-rose-50 dark:border-rose-500/30 dark:bg-rose-500/10";
  }
  return "border-line bg-bg-hover/25";
}

function modelBacktestingVerdict(summary: Record<string, unknown>) {
  const auc = numericMetric(summary.auc);
  const ks = numericMetric(summary.ks);
  const hasAuc = auc !== null;
  const hasKs = ks !== null;
  const hasSignalMetric = hasAuc || hasKs;
  if (hasSignalMetric && (!hasAuc || auc >= 0.8) && (!hasKs || ks >= 0.35)) {
    return {
      label: "Modelo solido",
      detail: "Separación y capacidad de ranking en buen nivel.",
      className: "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300",
      Icon: CheckCircle2,
    };
  }
  if ((hasAuc && auc >= 0.65) || (hasKs && ks >= 0.25)) {
    return {
      label: "Revisar calibracion",
      detail: "Hay señal útil, pero conviene revisar cortes, segmentos y estabilidad.",
      className: "border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300",
      Icon: AlertTriangle,
    };
  }
  return {
    label: "Requiere atencion",
    detail: "Las metricas principales estan bajas para uso operativo.",
    className: "border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300",
    Icon: AlertTriangle,
  };
}

const BACKTESTING_METRIC_LABELS: Record<string, string> = {
  rows: "Registros",
  auc: "AUC",
  gini: "Gini",
  ks: "KS",
  precision: "Precisión",
  recall: "Recall",
  f1_score: "F1",
  accuracy: "Accuracy",
  positive_rate: "Tasa positiva",
  negative_rate: "Tasa negativa",
  engine: "Motor",
};

const BACKTESTING_METRIC_HINTS: Record<string, string> = {
  auc: "Capacidad de separar buenos y malos.",
  gini: "Transformación del AUC para ranking.",
  ks: "Máxima separación entre distribuciones.",
  precision: "Acierto entre casos predichos positivos.",
  recall: "Cobertura de positivos reales.",
  f1_score: "Balance entre precisión y recall.",
  accuracy: "Acierto total del corte configurado.",
  positive_rate: "Proporcion marcada como positiva.",
  negative_rate: "Proporcion marcada como negativa.",
};

const BACKTESTING_PRIMARY_METRICS = ["auc", "gini", "ks"];
const BACKTESTING_SECONDARY_METRICS = ["rows", "engine", "precision", "recall", "f1_score", "accuracy", "positive_rate", "negative_rate"];
const BACKTESTING_SEGMENT_COLUMN_KEY = "__dagflow_segment_scope";
const BACKTESTING_GENERAL_PERIOD_LABEL = "General";
const BACKTESTING_PERIOD_COLUMNS = ["period", "periodo", "fecha", "date"];
const BACKTESTING_CONFUSION_COLUMNS = ["tp", "fp", "tn", "fn"];
const BACKTESTING_TABLE_EXCLUDED_COLUMNS = new Set([
  "group",
  "confusion_matrix",
  "decile",
  "lift",
  "gain",
]);

function normalizeBacktestingPeriodRows(
  report: Record<string, unknown>,
  value: unknown,
  options: { fallbackToGroup?: boolean } = {},
) {
  const configuredColumn = previewCellValue(report.period_column).trim();
  return rowsFromList(value).map((row) => {
    const canonicalValue = backtestingPeriodValue(row);
    const configuredValue = configuredColumn ? previewCellValue(row[configuredColumn]).trim() : "";
    const legacyGroupValue = options.fallbackToGroup ? previewCellValue(row.group).trim() : "";
    const period = canonicalValue || configuredValue || legacyGroupValue;
    return period ? { ...row, period } : row;
  });
}

type BacktestingLegacyPeriodMode = "cascade" | "breakdown";

function backtestingCountSignature(row: Record<string, unknown>) {
  const confusion = isPlainRecord(row.confusion_matrix) ? row.confusion_matrix : {};
  const values = [row.rows, confusion.tp, confusion.fp, confusion.tn, confusion.fn].map(numericMetric);
  if (values.some((value) => value === null)) return "";
  return values.map((value) => Math.round(value ?? 0)).join(":");
}

function aggregateBacktestingCountSignature(rows: Record<string, unknown>[]) {
  if (!rows.length) return "";
  const totals = rows.reduce(
    (result, row) => {
      const confusion = isPlainRecord(row.confusion_matrix) ? row.confusion_matrix : {};
      const values = [row.rows, confusion.tp, confusion.fp, confusion.tn, confusion.fn].map(numericMetric);
      if (values.some((value) => value === null)) return null;
      return result?.map((value, index) => value + (values[index] ?? 0)) ?? null;
    },
    [0, 0, 0, 0, 0] as number[] | null,
  );
  return totals ? totals.map((value) => Math.round(value)).join(":") : "";
}

function repairLegacyBacktestingPeriodRows(
  report: Record<string, unknown>,
  value: unknown,
  detailedPeriodRows: Record<string, unknown>[],
  segmentColumns: string[],
  mode: BacktestingLegacyPeriodMode,
) {
  const rows = normalizeBacktestingPeriodRows(report, value);
  if (!rows.some((row) => !backtestingHasPeriodValue(row)) || !detailedPeriodRows.length) return rows;

  const periodGroups = new Map<string, Record<string, unknown>[]>();
  detailedPeriodRows.forEach((row) => {
    const period = backtestingPeriodValue(row);
    if (!period) return;
    periodGroups.set(period, [...(periodGroups.get(period) ?? []), row]);
  });

  return rows.map((row) => {
    if (backtestingHasPeriodValue(row)) return row;
    const signature = backtestingCountSignature(row);
    if (!signature) return row;

    const matchColumns = mode === "cascade"
      ? segmentColumns.slice(0, backtestingSegmentLevel(row) || segmentColumns.length)
      : [previewCellValue(row.segment_column).trim()].filter(Boolean);
    const usableColumns = matchColumns.filter((column) => Object.prototype.hasOwnProperty.call(row, column));
    if (!usableColumns.length) return row;

    const matchingPeriods = Array.from(periodGroups.entries()).flatMap(([period, periodRows]) => {
      const matchingRows = periodRows.filter((candidate) =>
        usableColumns.every((column) =>
          backtestingSegmentValueKey(candidate[column]) === backtestingSegmentValueKey(row[column]),
        ),
      );
      return aggregateBacktestingCountSignature(matchingRows) === signature ? [period] : [];
    });
    return matchingPeriods.length === 1 ? { ...row, period: matchingPeriods[0] } : row;
  });
}

function normalizeBacktestingReportPeriodCollections(report: Record<string, unknown>): Record<string, unknown> {
  const periodRows = normalizeBacktestingPeriodRows(report, report.metrics_by_period, { fallbackToGroup: true });
  const detailedPeriodRows = normalizeBacktestingPeriodRows(report, report.metrics_by_period_segment);
  const segmentColumns = backtestingSegmentColumns(report, [
    ...rowsFromList(report.metrics_by_segment),
    ...rowsFromList(report.metrics_by_segment_cascade),
    ...rowsFromList(report.metrics_by_segment_breakdown),
    ...detailedPeriodRows,
  ]);
  const cascadeRows = repairLegacyBacktestingPeriodRows(
    report,
    report.metrics_by_period_segment_cascade,
    detailedPeriodRows,
    segmentColumns,
    "cascade",
  );
  const breakdownRows = repairLegacyBacktestingPeriodRows(
    report,
    report.metrics_by_period_segment_breakdown,
    detailedPeriodRows,
    segmentColumns,
    "breakdown",
  );
  return {
    ...report,
    metrics_by_period: periodRows,
    metrics_by_period_segment: detailedPeriodRows,
    metrics_by_period_segment_cascade: cascadeRows,
    metrics_by_period_segment_breakdown: breakdownRows,
  };
}

function sortBacktestingPeriodRows(rows: Record<string, unknown>[]) {
  return [...rows].sort((left, right) =>
    backtestingPeriodValue(left).localeCompare(backtestingPeriodValue(right), undefined, {
      numeric: true,
      sensitivity: "base",
    }),
  );
}

function hasBacktestingMetricValue(metrics: Record<string, unknown>, key: string) {
  return Object.prototype.hasOwnProperty.call(metrics, key) && metrics[key] !== null && metrics[key] !== undefined && metrics[key] !== "";
}

function visibleBacktestingMetricKeys(metrics: Record<string, unknown>, keys: string[]) {
  return keys.filter((key) => hasBacktestingMetricValue(metrics, key));
}

function backtestingSegmentColumns(report: Record<string, unknown>, rows: Record<string, unknown>[]) {
  const configured = Array.isArray(report.segment_columns)
    ? report.segment_columns.map((column) => previewCellValue(column).trim()).filter(Boolean)
    : [];
  if (configured.length) return Array.from(new Set(configured));
  const reserved = new Set([
    ...BACKTESTING_PERIOD_COLUMNS,
    ...BACKTESTING_PRIMARY_METRICS,
    ...BACKTESTING_SECONDARY_METRICS,
    ...BACKTESTING_CONFUSION_COLUMNS,
    "group",
    "confusion_matrix",
    "decile",
    "bad_rate",
    "lift",
    "gain",
  ]);
  const candidates = rows.flatMap((row) => Object.keys(row).filter((column) => !reserved.has(column)));
  return Array.from(new Set(candidates)).sort((left, right) => left.localeCompare(right));
}

function backtestingSegmentParts(row: Record<string, unknown>, segmentColumns: string[]) {
  return segmentColumns
    .filter((column) => Object.prototype.hasOwnProperty.call(row, column))
    .map((column) => ({
      column,
      value: previewCellValue(row[column]) || "NULL",
    }));
}

function backtestingSegmentLabel(row: Record<string, unknown>, segmentColumns: string[]) {
  const parts = backtestingSegmentParts(row, segmentColumns);
  if (parts.length) return parts.map((part) => `${part.column}: ${part.value}`).join(" · ");
  return segmentOptionLabel(row.group);
}

function backtestingSegmentKey(row: Record<string, unknown>, segmentColumns: string[]) {
  return segmentOptionKey(row.group ?? backtestingSegmentLabel(row, segmentColumns));
}

function backtestingSegmentValueKey(value: unknown) {
  return segmentOptionKey(value);
}

function backtestingSegmentValueLabel(value: unknown) {
  return previewCellValue(value) || "NULL";
}

function backtestingSegmentFiltersFromRow(row: Record<string, unknown>, segmentColumns: string[]) {
  return Object.fromEntries(
    segmentColumns.map((column) => [column, backtestingSegmentValueKey(row[column])]),
  ) as Record<string, string>;
}

function backtestingRowMatchesSegmentFilters(
  row: Record<string, unknown>,
  filters: Record<string, string>,
  columns: string[],
) {
  return columns.every((column) => !filters[column] || backtestingSegmentValueKey(row[column]) === filters[column]);
}

function backtestingSegmentRowFromFilters(
  rows: Record<string, unknown>[],
  segmentColumns: string[],
  filters: Record<string, string>,
) {
  if (!segmentColumns.length || !segmentColumns.every((column) => filters[column])) return null;
  return rows.find((row) => backtestingRowMatchesSegmentFilters(row, filters, segmentColumns)) ?? null;
}

function backtestingSegmentRowForIndependentFilters(
  segmentRows: Record<string, unknown>[],
  cascadeRows: Record<string, unknown>[],
  breakdownRows: Record<string, unknown>[],
  segmentColumns: string[],
  filters: Record<string, string>,
) {
  const activeColumns = segmentColumns.filter((column) => filters[column]);
  if (!activeColumns.length) return null;

  // A single facet must use the marginal aggregate calculated by the engine.
  // This makes selections such as channel=app exact across every parent.
  if (activeColumns.length === 1) {
    const column = activeColumns[0];
    return breakdownRows.find((row) =>
      previewCellValue(row.segment_column) === column &&
      backtestingSegmentValueKey(row.segment_value) === filters[column],
    ) ?? null;
  }

  // A fully specified combination is present in metrics_by_segment.
  if (activeColumns.length === segmentColumns.length) {
    return backtestingSegmentRowFromFilters(segmentRows, segmentColumns, filters);
  }

  // Prefix cuts with three or more dimensions are exact cascade aggregates.
  const prefixColumns = segmentColumns.slice(0, activeColumns.length);
  if (prefixColumns.every((column, index) => activeColumns[index] === column)) {
    return cascadeRows.find((row) =>
      backtestingSegmentLevel(row) === activeColumns.length &&
      backtestingRowMatchesSegmentFilters(row, filters, prefixColumns),
    ) ?? null;
  }

  // The report contract does not invent metrics for an arbitrary partial
  // intersection. Returning null is safer than displaying a misleading total.
  return null;
}

function completeBacktestingSegmentFilters(
  rows: Record<string, unknown>[],
  segmentColumns: string[],
  filters: Record<string, string>,
) {
  const activeColumns = segmentColumns.filter((column) => filters[column]);
  const firstMatchingRow = rows.find((row) => backtestingRowMatchesSegmentFilters(row, filters, activeColumns));
  return firstMatchingRow ? backtestingSegmentFiltersFromRow(firstMatchingRow, segmentColumns) : filters;
}

function backtestingSegmentDimensionOptions(
  rows: Record<string, unknown>[],
  segmentColumns: string[],
  columnIndex: number,
  filters: Record<string, string>,
) {
  const previousColumns = segmentColumns.slice(0, columnIndex);
  const column = segmentColumns[columnIndex];
  const options = new Map<string, { key: string; label: string; count: number }>();
  rows
    .filter((row) => backtestingRowMatchesSegmentFilters(row, filters, previousColumns))
    .forEach((row) => {
      const key = backtestingSegmentValueKey(row[column]);
      const current = options.get(key);
      options.set(key, {
        key,
        label: backtestingSegmentValueLabel(row[column]),
        count: (current?.count ?? 0) + 1,
      });
    });
  return Array.from(options.values()).sort((left, right) =>
    left.label.localeCompare(right.label, undefined, { numeric: true, sensitivity: "base" }),
  );
}

function backtestingBreakdownRowsForColumn(rows: Record<string, unknown>[], column: string) {
  return rows
    .filter((row) => previewCellValue(row.segment_column) === column)
    .sort((left, right) =>
      backtestingSegmentValueLabel(left.segment_value).localeCompare(
        backtestingSegmentValueLabel(right.segment_value),
        undefined,
        { numeric: true, sensitivity: "base" },
      ),
    );
}

function backtestingSegmentLevel(row: Record<string, unknown>) {
  const level = Number(row.segment_level);
  return Number.isFinite(level) && level > 0 ? Math.floor(level) : 0;
}

function backtestingSegmentFiltersFromCascadeRow(row: Record<string, unknown>, segmentColumns: string[]) {
  const level = backtestingSegmentLevel(row);
  return Object.fromEntries(
    segmentColumns
      .slice(0, level)
      .map((column) => [column, backtestingSegmentValueKey(row[column])]),
  ) as Record<string, string>;
}

function backtestingSelectedCascadeDepth(filters: Record<string, string>, segmentColumns: string[]) {
  let depth = 0;
  for (const column of segmentColumns) {
    if (!filters[column]) break;
    depth += 1;
  }
  return depth;
}

function backtestingCascadeRowsForLevel(
  rows: Record<string, unknown>[],
  level: number,
  filters: Record<string, string>,
  segmentColumns: string[],
) {
  const parentColumns = segmentColumns.slice(0, Math.max(0, level - 1));
  return rows
    .filter((row) => backtestingSegmentLevel(row) === level)
    .filter((row) => backtestingRowMatchesSegmentFilters(row, filters, parentColumns))
    .sort((left, right) =>
      backtestingSegmentValueLabel(left.segment_value).localeCompare(
        backtestingSegmentValueLabel(right.segment_value),
        undefined,
        { numeric: true, sensitivity: "base" },
      ),
    );
}

function backtestingRowsWithSegmentScope(rows: Record<string, unknown>[], segmentColumns: string[]) {
  return rows.map((row) => ({
    ...row,
    ...(BACKTESTING_PERIOD_COLUMNS.some((column) => previewCellValue(row[column]).trim())
      ? {}
      : { period: BACKTESTING_GENERAL_PERIOD_LABEL }),
    [BACKTESTING_SEGMENT_COLUMN_KEY]: backtestingSegmentLabel(row, segmentColumns),
  }));
}

function backtestingComparisonColumns(rows: Record<string, unknown>[], segmentColumns: string[]) {
  const seen = new Set(rows.flatMap((row) => Object.keys(row)));
  const hidden = new Set([...BACKTESTING_TABLE_EXCLUDED_COLUMNS, ...segmentColumns]);
  const hasSegment = rows.some((row) => previewCellValue(row[BACKTESTING_SEGMENT_COLUMN_KEY]).trim());
  const preferred = [
    ...BACKTESTING_PERIOD_COLUMNS,
    ...(hasSegment ? [BACKTESTING_SEGMENT_COLUMN_KEY] : []),
    "segment_level",
    "segment_column",
    "segment_value",
    "parent_group",
    "rows",
    ...BACKTESTING_PRIMARY_METRICS,
    "precision",
    "recall",
    "f1_score",
    "accuracy",
    "positive_rate",
    "negative_rate",
    "engine",
    ...BACKTESTING_CONFUSION_COLUMNS,
  ];
  return [
    ...preferred.filter((column) => seen.has(column) && !hidden.has(column)),
    ...Array.from(seen)
      .filter((column) => !preferred.includes(column) && !hidden.has(column))
      .sort((left, right) => left.localeCompare(right)),
  ];
}

function backtestingColumnLabel(column: string) {
  if (column === BACKTESTING_SEGMENT_COLUMN_KEY) return "Segmento";
  if (column === "segment_level") return "Nivel";
  if (column === "segment_column") return "Campo";
  if (column === "segment_value") return "Valor";
  if (column === "parent_group") return "Padre";
  if (BACKTESTING_PERIOD_COLUMNS.includes(column)) return "Período";
  return BACKTESTING_METRIC_LABELS[column] ?? column.replace(/_/g, " ");
}

function ModelMetricCard({
  metricKey,
  value,
  prominent = false,
}: {
  metricKey: string;
  value: unknown;
  prominent?: boolean;
}) {
  const lower = metricKey.toLowerCase();
  const canProgress = numericMetric(value) !== null && lower !== "rows" && lower !== "engine";
  return (
    <div
      className={`rounded-xl border px-3 py-2.5 ${metricToneClass(metricKey, value)} ${prominent ? "md:px-4 md:py-3" : ""}`}
      data-backtesting-metric={lower}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="truncate text-[10px] font-bold uppercase tracking-wider text-ink-muted">
            {BACKTESTING_METRIC_LABELS[lower] ?? metricKey.replace(/_/g, " ")}
          </div>
          <div className={`${prominent ? "text-2xl" : "text-lg"} mt-1 truncate font-mono font-semibold text-ink-primary`}>
            {metricValue(metricKey, value)}
          </div>
        </div>
        {prominent && <Activity className="mt-0.5 h-4 w-4 shrink-0 text-ink-muted" />}
      </div>
      {BACKTESTING_METRIC_HINTS[lower] && (
        <div className="mt-1 line-clamp-2 text-[11px] leading-snug text-ink-muted">{BACKTESTING_METRIC_HINTS[lower]}</div>
      )}
      {canProgress && (
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-bg-input">
          <div className="h-full rounded-full bg-current opacity-70" style={{ width: metricProgressWidth(value, 1) }} />
        </div>
      )}
    </div>
  );
}

function BacktestingConfusionMatrix({
  confusion,
  scopeLabel,
}: {
  confusion: Record<string, unknown>;
  scopeLabel: string;
}) {
  const tp = numericMetric(confusion.tp) ?? 0;
  const fp = numericMetric(confusion.fp) ?? 0;
  const fn = numericMetric(confusion.fn) ?? 0;
  const tn = numericMetric(confusion.tn) ?? 0;
  const total = tp + fp + fn + tn;
  const percentageOfTotal = (value: number) =>
    Math.max(0, Math.min(100, total > 0 ? (value / total) * 100 : 0));
  const formatPercentage = (value: number) => `${value.toFixed(1).replace(".", ",")}%`;
  const cells = [
    { key: "tp", label: "TP", value: tp, detail: "Real 1 / Pred 1", className: "border-emerald-300 bg-emerald-50 dark:border-emerald-500/30 dark:bg-emerald-500/10" },
    { key: "fn", label: "FN", value: fn, detail: "Real 1 / Pred 0", className: "border-rose-300 bg-rose-50 dark:border-rose-500/30 dark:bg-rose-500/10" },
    { key: "fp", label: "FP", value: fp, detail: "Real 0 / Pred 1", className: "border-amber-300 bg-amber-50 dark:border-amber-500/30 dark:bg-amber-500/10" },
    { key: "tn", label: "TN", value: tn, detail: "Real 0 / Pred 0", className: "border-slate-300 bg-slate-50 dark:border-slate-500/30 dark:bg-slate-500/10" },
  ];
  return (
    <div className="rounded-xl border border-line bg-bg-panel p-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-sm font-semibold text-ink-primary"><T es={"Matriz de confusión"} en={"confusion matrix"} /></div>
          <div className="mt-0.5 text-xs text-ink-muted">{scopeLabel}</div>
        </div>
        <span className="rounded-lg border border-line bg-bg-hover/30 px-2.5 py-1 text-xs font-semibold text-ink-secondary">
          {total.toLocaleString()} <T es={"casos"} en={"cases"} />
        </span>
      </div>
      <div className="mt-4 grid grid-cols-[74px_1fr_1fr] gap-2 text-xs">
        <div />
        <div className="rounded-lg border border-line bg-bg-hover/30 px-2 py-1.5 text-center font-semibold text-ink-secondary">
          <T es={"Pred. 1"} en={"Pred. 1"} />
        </div>
        <div className="rounded-lg border border-line bg-bg-hover/30 px-2 py-1.5 text-center font-semibold text-ink-secondary">
          <T es={"Pred. 0"} en={"Pred. 0"} />
        </div>
        <div className="flex items-center justify-center rounded-lg border border-line bg-bg-hover/30 px-2 py-2 font-semibold text-ink-secondary">
          <T es={"Real 1"} en={"Actual 1"} />
        </div>
        {cells.slice(0, 2).map((cell) => (
          <div
            key={cell.key}
            className={`rounded-xl border px-3 py-2.5 ${cell.className}`}
            data-confusion-cell={cell.key}
            data-confusion-percentage={percentageOfTotal(cell.value).toFixed(1)}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-ink-muted">{cell.label}</span>
              <span className="text-[10px] text-ink-muted">{cell.detail}</span>
            </div>
            <div className="mt-1 flex flex-wrap items-end justify-between gap-x-3 gap-y-1">
              <div className="font-mono text-2xl font-semibold text-ink-primary">{cell.value.toLocaleString()}</div>
              <div className="rounded-md border border-current/10 bg-white/45 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink-secondary dark:bg-black/10">
                {formatPercentage(percentageOfTotal(cell.value))} <T es={"del total"} en={"of the total"} />
              </div>
            </div>
            <div className="mt-2 h-1 overflow-hidden rounded-full bg-white/65 dark:bg-black/15" aria-hidden="true">
              <div
                className="h-full rounded-full bg-current opacity-45"
                style={{ width: `${percentageOfTotal(cell.value)}%` }}
              />
            </div>
          </div>
        ))}
        <div className="flex items-center justify-center rounded-lg border border-line bg-bg-hover/30 px-2 py-2 font-semibold text-ink-secondary">
          <T es={"Real 0"} en={"Actual 0"} />
        </div>
        {cells.slice(2).map((cell) => (
          <div
            key={cell.key}
            className={`rounded-xl border px-3 py-2.5 ${cell.className}`}
            data-confusion-cell={cell.key}
            data-confusion-percentage={percentageOfTotal(cell.value).toFixed(1)}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-ink-muted">{cell.label}</span>
              <span className="text-[10px] text-ink-muted">{cell.detail}</span>
            </div>
            <div className="mt-1 flex flex-wrap items-end justify-between gap-x-3 gap-y-1">
              <div className="font-mono text-2xl font-semibold text-ink-primary">{cell.value.toLocaleString()}</div>
              <div className="rounded-md border border-current/10 bg-white/45 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink-secondary dark:bg-black/10">
                {formatPercentage(percentageOfTotal(cell.value))} <T es={"del total"} en={"of the total"} />
              </div>
            </div>
            <div className="mt-2 h-1 overflow-hidden rounded-full bg-white/65 dark:bg-black/15" aria-hidden="true">
              <div
                className="h-full rounded-full bg-current opacity-45"
                style={{ width: `${percentageOfTotal(cell.value)}%` }}
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function BacktestingSegmentCell({
  row,
  segmentColumns,
}: {
  row: Record<string, unknown>;
  segmentColumns: string[];
}) {
  const tr = useTr();
  const parts = backtestingSegmentParts(row, segmentColumns);
  if (!parts.length) {
    return (
      <span className="block min-w-[180px] max-w-[320px] truncate font-mono text-[11px] font-semibold text-ink-primary">
        {previewCellValue(row[BACKTESTING_SEGMENT_COLUMN_KEY]) || tr("Sin segmento", "No segment")}
      </span>
    );
  }
  return (
    <div className="flex min-w-[280px] max-w-[460px] flex-wrap gap-1.5">
      {parts.map((part) => (
        <span
          key={`${part.column}-${part.value}`}
          className="inline-grid max-w-[220px] grid-cols-[auto_minmax(0,1fr)] items-center gap-1.5 rounded-md border border-brand-300/50 bg-brand-500/10 px-2 py-1 text-[11px] dark:border-brand-500/30"
          title={`${part.column}: ${part.value}`}
        >
          <span className="max-w-[86px] truncate text-[9px] font-bold uppercase tracking-wider text-brand-600 dark:text-brand-300">
            {part.column}
          </span>
          <span className="min-w-0 truncate font-mono font-semibold text-ink-primary">{part.value}</span>
        </span>
      ))}
    </div>
  );
}

function BacktestingComparisonValueCell({
  column,
  value,
}: {
  column: string;
  value: unknown;
}) {
  const lower = column.toLowerCase();
  const number = numericMetric(value);
  const shouldRenderBar =
    number !== null &&
    lower !== "rows" &&
    lower !== "engine" &&
    !BACKTESTING_CONFUSION_COLUMNS.includes(lower) &&
    (BACKTESTING_PRIMARY_METRICS.includes(lower) ||
      BACKTESTING_TREND_METRICS.includes(lower) ||
      lower.includes("rate"));
  if (BACKTESTING_PERIOD_COLUMNS.includes(lower)) {
    const periodLabel = previewCellValue(value) || BACKTESTING_GENERAL_PERIOD_LABEL;
    const isGeneral = periodLabel === BACKTESTING_GENERAL_PERIOD_LABEL;
    return (
      <span
        className={
          "inline-flex max-w-[180px] items-center rounded-md border px-2 py-1 font-mono text-[11px] font-semibold " +
          (isGeneral
            ? "border-brand-300/60 bg-brand-500/10 text-brand-700 dark:border-brand-500/35 dark:text-brand-300"
            : "border-line bg-bg-input text-ink-primary")
        }
      >
        <span className="truncate">{periodLabel}</span>
      </span>
    );
  }
  return (
    <div className="min-w-[104px]">
      <div className="truncate font-mono text-[11px] font-semibold text-ink-primary" title={previewCellValue(value)}>
        {number !== null ? metricValue(column, number) : previewCellValue(value) || "NULL"}
      </div>
      {shouldRenderBar && (
        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-bg-input">
          <div className="h-full rounded-full bg-brand-500" style={{ width: metricProgressWidth(number, 1) }} />
        </div>
      )}
    </div>
  );
}

function BacktestingComparisonTable({
  title,
  subtitle,
  rows,
  segmentColumns,
  sort,
  onSort,
  maxHeightClass = "max-h-96",
}: {
  title: string;
  subtitle?: string;
  rows: Record<string, unknown>[];
  segmentColumns: string[];
  sort: PreviewSort;
  onSort: (next: PreviewSort) => void;
  maxHeightClass?: string;
}) {
  const tr = useTr();
  const [globalFilter, setGlobalFilter] = useState("");
  const [columnFilters, setColumnFilters] = useState<PreviewColumnFilters>({});
  const tableRows = useMemo(() => backtestingRowsWithSegmentScope(rows, segmentColumns), [rows, segmentColumns]);
  const columns = useMemo(() => backtestingComparisonColumns(tableRows, segmentColumns), [segmentColumns, tableRows]);
  useEffect(() => {
    setColumnFilters((current) => {
      const available = new Set(columns);
      const next = Object.fromEntries(Object.entries(current).filter(([column]) => available.has(column)));
      return Object.keys(next).length === Object.keys(current).length ? current : next;
    });
  }, [columns]);
  const filteredRows = useMemo(
    () => filterPreviewRows(tableRows, columns, globalFilter, columnFilters),
    [columnFilters, columns, globalFilter, tableRows],
  );
  const sortedRows = useMemo(() => sortPreviewRows(filteredRows, sort), [filteredRows, sort]);
  const activeFilterCount = useMemo(
    () => (globalFilter.trim() ? 1 : 0) + Object.values(columnFilters).filter((value) => value.trim()).length,
    [columnFilters, globalFilter],
  );
  const clearFilters = useCallback(() => {
    setGlobalFilter("");
    setColumnFilters({});
  }, []);

  return (
    <div className="flex min-h-0 min-w-0 flex-col rounded-xl border border-line bg-bg-panel">
      <div className="flex flex-col gap-3 border-b border-line px-4 py-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <div className="text-sm font-semibold text-ink-primary">{title}</div>
          {subtitle && <div className="mt-0.5 text-xs text-ink-muted">{subtitle}</div>}
        </div>
        <div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2">
          <label className="relative min-w-[220px] flex-1 lg:max-w-sm">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted" />
            <input
              value={globalFilter}
              onChange={(event) => setGlobalFilter(event.target.value)}
              className="input h-8 pl-8 text-xs"
              placeholder={tr("Buscar en el comparativo...", "Search in the comparison...")}
              aria-label={tr("Filtrar comparativo de backtesting", "Filter backtesting comparison")}
            />
          </label>
          {activeFilterCount > 0 && (
            <button type="button" className="btn-secondary h-8 px-2 text-xs" onClick={clearFilters}>
              <T es="Limpiar filtros" en="Clear filters" />
            </button>
          )}
          <span className="shrink-0 rounded-md border border-line bg-bg-input px-2 py-1 text-[10px] font-semibold text-ink-secondary">
            {sortedRows.length} <T es={"de"} en={"of"} /> {tableRows.length} <T es={"visibles"} en={"visible"} />
          </span>
        </div>
      </div>
      {columns.length === 0 ? (
        <div className="px-4 py-10 text-center text-sm text-ink-muted"><T es={"No hay columnas para mostrar."} en={"There are no columns to display."} /></div>
      ) : (
        <div className={`${maxHeightClass} min-w-0 overflow-auto [scrollbar-gutter:stable]`}>
          <table className="w-max min-w-full border-separate border-spacing-0 text-left text-xs">
            <thead className="sticky top-0 z-10 bg-bg-panel">
              <tr>
                <th className="sticky left-0 z-20 border-b border-r border-line bg-bg-panel px-3 py-2 font-mono text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                  #
                </th>
                {columns.map((column) => (
                  <th
                    key={column}
                    className="whitespace-nowrap border-b border-line px-3 py-2 font-mono text-[10px] font-bold uppercase tracking-wider text-ink-muted"
                  >
                    <button
                      type="button"
                      className="flex min-w-[118px] items-center justify-between gap-2 text-left"
                      onClick={() =>
                        onSort(
                          sort?.column === column
                            ? { column, direction: sort.direction === "asc" ? "desc" : "asc" }
                            : { column, direction: "asc" },
                        )
                      }
                    >
                      <span className="truncate">{backtestingColumnLabel(column)}</span>
                      {sort?.column === column && sort.direction === "desc" ? (
                        <ArrowDownAZ className="h-3.5 w-3.5" />
                      ) : (
                        <ArrowUpAZ className="h-3.5 w-3.5 text-ink-muted/70" />
                      )}
                    </button>
                  </th>
                ))}
              </tr>
              <tr>
                <th className="sticky left-0 z-20 border-b border-r border-line/60 bg-bg-base/35 px-3 py-2 font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-ink-muted/50">
                  <T es={"Filtros"} en={"Filters"} />
                </th>
                {columns.map((column) => (
                  <th key={`${column}-filter`} className="border-b border-line/60 bg-bg-base/35 px-3 py-2">
                    <input
                      value={columnFilters[column] ?? ""}
                      onChange={(event) => setColumnFilters((current) => ({ ...current, [column]: event.target.value }))}
                      className="h-7 min-w-[118px] rounded-md border border-line/70 bg-bg-input/45 px-2 font-mono text-[11px] text-ink-secondary/80 outline-none transition-colors placeholder:text-ink-muted/45 focus:border-brand-300/70 focus:bg-bg-input focus:text-ink-primary"
                      placeholder={`Filtrar ${backtestingColumnLabel(column)}`}
                      aria-label={`Filtrar ${backtestingColumnLabel(column)}`}
                    />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sortedRows.length === 0 ? (
                <tr>
                  <td colSpan={columns.length + 1} className="px-4 py-10 text-center text-sm text-ink-muted">
                    <T es={"No hay filas que cumplan los filtros actuales."} en={"There are no rows that match the current filters."} />
                  </td>
                </tr>
              ) : (
                sortedRows.map((row, index) => (
                  <tr key={index} className="odd:bg-bg-hover/20">
                    <td className="sticky left-0 border-b border-r border-line/70 bg-bg-panel px-3 py-3 font-mono text-[11px] text-ink-muted">
                      {index + 1}
                    </td>
                    {columns.map((column) => (
                      <td
                        key={`${index}-${column}`}
                        className={
                          "border-b border-line/45 px-3 py-2.5 align-middle " +
                          (column === BACKTESTING_SEGMENT_COLUMN_KEY ? "min-w-[300px]" : "max-w-[280px] whitespace-nowrap")
                        }
                        title={column === BACKTESTING_SEGMENT_COLUMN_KEY ? previewCellValue(row[column]) : previewCellValue(row[column])}
                      >
                        {column === BACKTESTING_SEGMENT_COLUMN_KEY ? (
                          <BacktestingSegmentCell row={row} segmentColumns={segmentColumns} />
                        ) : (
                          <BacktestingComparisonValueCell column={column} value={row[column]} />
                        )}
                      </td>
                    ))}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

const BACKTESTING_TREND_METRICS = ["auc", "gini", "ks", "precision", "recall", "f1_score", "accuracy"];

function BacktestingFilterGroup({
  title,
  eyebrow,
  count,
  children,
}: {
  title: string;
  eyebrow: string;
  count: number;
  children: ReactNode;
}) {
  return (
    <section className="rounded-xl border border-line bg-bg-panel/80 p-2.5" data-filter-column={title}>
      <div className="flex items-start justify-between gap-2 px-1">
        <div className="min-w-0">
          <div className="text-[9px] font-bold uppercase tracking-[0.16em] text-ink-muted">{eyebrow}</div>
          <div className="mt-0.5 truncate font-mono text-[11px] font-semibold text-ink-primary" title={title}>
            {title}
          </div>
        </div>
        <span className="rounded-md border border-line bg-bg-input px-1.5 py-0.5 font-mono text-[9px] font-semibold text-ink-muted">
          {count}
        </span>
      </div>
      <div className="mt-2 max-h-52 space-y-1 overflow-y-auto pr-1 [scrollbar-gutter:stable]">{children}</div>
    </section>
  );
}

function BacktestingFilterOption({
  label,
  detail,
  count,
  active,
  compatible = true,
  onClick,
  optionKey,
}: {
  label: string;
  detail?: string;
  count?: number | null;
  active: boolean;
  compatible?: boolean;
  onClick: () => void;
  optionKey: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      data-filter-option={optionKey}
      data-filter-compatible={compatible ? "true" : "false"}
      className={
        "group flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left transition " +
        (active
          ? "border-brand-500 bg-brand-500 text-white shadow-sm"
          : compatible
            ? "border-transparent bg-transparent text-ink-secondary hover:border-brand-300/70 hover:bg-brand-500/10 hover:text-ink-primary"
            : "border-transparent bg-transparent text-ink-muted opacity-45 hover:border-line hover:bg-bg-hover/60 hover:opacity-80")
      }
      title={detail ? `${label} · ${detail}` : label}
      onClick={onClick}
    >
      <span className="min-w-0">
        <span className="block truncate text-xs font-semibold">{label}</span>
        {detail && (
          <span className={`mt-0.5 block truncate text-[9px] ${active ? "text-white/75" : "text-ink-muted"}`}>
            {detail}
          </span>
        )}
      </span>
      <span className="inline-flex shrink-0 items-center gap-1">
        {typeof count === "number" && Number.isFinite(count) && (
          <span className={`font-mono text-[9px] ${active ? "text-white/75" : "text-ink-muted"}`}>
            {count.toLocaleString()}
          </span>
        )}
        {active && <CheckCircle2 className="h-3.5 w-3.5" />}
      </span>
    </button>
  );
}

function jsonForInlineScript(value: unknown) {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function escapeHtmlText(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character] ?? character);
}

function reportFilenamePart(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 72) || "modelo";
}

function localDateStamp() {
  const now = new Date();
  return [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
  ].join("-");
}

function downloadHtmlDocument(html: string, filenamePrefix: string) {
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${filenamePrefix}-${localDateStamp()}.html`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function buildBacktestingHtmlReport(
  report: Record<string, unknown>,
  options: { reportName?: string } = {},
) {
  const generatedAt = new Date().toLocaleString("es-CO", {
    timeZone: APP_TIME_ZONE,
    dateStyle: "medium",
    timeStyle: "short",
  });
  const reportName = options.reportName?.trim() || "Reporte de backtesting";
  const safeReportName = escapeHtmlText(reportName);
  const payload = jsonForInlineScript(normalizeBacktestingReportPeriodCollections(report));
  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Dagflow · ${safeReportName}</title>
  <style>
    :root {
      color-scheme: light;
      --bg: #f5f7fb;
      --panel: #ffffff;
      --panel-soft: #f8fafc;
      --ink: #172033;
      --muted: #75839a;
      --line: #d8e1ee;
      --brand: #a8662d;
      --brand-strong: #7c451d;
      --green: #31b06d;
      --green-soft: #edfdf4;
      --amber: #d39a24;
      --amber-soft: #fff8df;
      --red: #d94a5d;
      --red-soft: #fff0f2;
      --shadow: 0 22px 70px rgba(24, 34, 52, .12);
      font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    * { box-sizing: border-box; }
    body { margin: 0; background: radial-gradient(circle at top left, #fff7ec 0, transparent 380px), var(--bg); color: var(--ink); }
    button, select { font: inherit; }
    .page { width: min(1480px, calc(100% - 36px)); margin: 24px auto 42px; }
    .hero { border: 1px solid var(--line); border-radius: 24px; background: linear-gradient(135deg, #ffffff 0%, #f7fafc 60%, #fff7ed 100%); box-shadow: var(--shadow); padding: 24px; }
    .heroTop { display: flex; gap: 18px; align-items: flex-start; justify-content: space-between; }
    .eyebrow { color: var(--brand); font-size: 12px; font-weight: 800; letter-spacing: .16em; text-transform: uppercase; }
    h1 { margin: 6px 0 0; font-size: clamp(28px, 4vw, 44px); line-height: 1.02; letter-spacing: -.02em; }
    .subtitle { margin: 10px 0 0; color: var(--muted); max-width: 780px; font-size: 15px; line-height: 1.55; }
    .stamp { min-width: 210px; border: 1px solid var(--line); border-radius: 16px; background: rgba(255, 255, 255, .7); padding: 12px; color: var(--muted); font-size: 12px; }
    .stamp strong { display: block; color: var(--ink); font-size: 14px; margin-top: 3px; }
    .dashboardGrid { display: grid; grid-template-columns: minmax(0, 1fr) 274px; gap: 16px; align-items: start; margin-top: 16px; }
    .dashboardMain { min-width: 0; display: grid; gap: 16px; }
    .filterSidebar { position: sticky; top: 16px; max-height: calc(100vh - 32px); overflow-y: auto; border: 1px solid var(--line); border-radius: 22px; background: rgba(255, 255, 255, .96); box-shadow: 0 14px 38px rgba(24, 34, 52, .08); padding: 16px; }
    .filterSidebarTitle { color: var(--brand); font-size: 11px; font-weight: 850; letter-spacing: .14em; text-transform: uppercase; }
    .filterSidebarHint { margin: 5px 0 14px; color: var(--muted); font-size: 11px; line-height: 1.45; }
    .compatibilityToggle { width: 100%; margin-bottom: 12px; border: 1px solid var(--line); border-radius: 12px; background: var(--panel-soft); color: var(--ink); padding: 10px 11px; display: flex; align-items: center; justify-content: space-between; gap: 12px; text-align: left; cursor: pointer; }
    .compatibilityToggle.active { border-color: var(--brand); background: #fff7ed; }
    .compatibilityToggle strong { display: block; font-size: 12px; }
    .compatibilityToggle small { display: block; margin-top: 3px; color: var(--muted); font-size: 10px; line-height: 1.35; }
    .switchTrack { position: relative; width: 36px; height: 20px; flex: 0 0 auto; border: 1px solid var(--line); border-radius: 999px; background: var(--panel); transition: .18s ease; }
    .switchTrack::after { content: ""; position: absolute; top: 2px; left: 2px; width: 14px; height: 14px; border-radius: 999px; background: #94a3b8; transition: .18s ease; }
    .compatibilityToggle.active .switchTrack { border-color: var(--brand); background: var(--brand); }
    .compatibilityToggle.active .switchTrack::after { transform: translateX(16px); background: #fff; }
    .toolbar { display: grid; gap: 10px; align-items: stretch; }
    .control { min-height: 46px; border: 1px solid var(--line); border-radius: 14px; background: var(--panel); padding: 8px 12px; display: flex; align-items: center; gap: 10px; }
    .control.stacked { align-items: stretch; flex-direction: column; }
    .control label { color: var(--muted); font-size: 11px; font-weight: 800; letter-spacing: .12em; text-transform: uppercase; white-space: nowrap; }
    select { width: 100%; border: 0; outline: 0; background: transparent; color: var(--ink); font-weight: 750; }
    .segmentControls { display: grid; gap: 8px; align-items: stretch; }
    .segmentReset { border: 1px solid var(--line); background: var(--panel-soft); color: var(--muted); border-radius: 10px; padding: 9px 11px; font-size: 12px; font-weight: 850; cursor: pointer; }
    .segmentReset.active { border-color: var(--brand); background: var(--brand); color: #fff; }
    .segmentPick { border: 1px solid var(--line); border-radius: 10px; background: var(--panel-soft); padding: 7px 9px; }
    .segmentPick span { display: block; margin-bottom: 4px; color: var(--muted); font-size: 9px; font-weight: 850; letter-spacing: .12em; text-transform: uppercase; }
    .metricTabs { display: flex; flex-wrap: wrap; gap: 8px; }
    .metricTabs button, .action { border: 1px solid var(--line); background: var(--panel); color: var(--ink); border-radius: 12px; padding: 10px 13px; font-size: 12px; font-weight: 800; cursor: pointer; transition: .18s ease; }
    .metricTabs button.active, .action.primary { border-color: var(--brand); background: var(--brand); color: white; box-shadow: 0 10px 22px rgba(168, 102, 45, .22); }
    .grid { display: grid; gap: 16px; }
    .mainGrid { grid-template-columns: minmax(0, .86fr) minmax(0, 1.14fr); align-items: start; }
    .kpiGrid { grid-template-columns: repeat(3, 1fr); margin-top: 18px; }
    .opsGrid { grid-template-columns: repeat(2, 1fr); }
    .panel { border: 1px solid var(--line); border-radius: 22px; background: rgba(255, 255, 255, .92); box-shadow: 0 14px 38px rgba(24, 34, 52, .08); overflow: hidden; }
    .panelHeader { padding: 18px 18px 0; display: flex; justify-content: space-between; gap: 12px; align-items: flex-start; }
    .panelHeaderActions { display: flex; max-width: 620px; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
    .panelTitle { font-size: 15px; font-weight: 850; }
    .panelHint { margin-top: 4px; color: var(--muted); font-size: 12px; }
    .panelBody { min-width: 0; padding: 16px; }
    .badge { display: inline-flex; align-items: center; gap: 8px; border: 1px solid var(--line); border-radius: 999px; background: var(--panel-soft); padding: 7px 10px; color: var(--muted); font-size: 12px; font-weight: 800; }
    .verdict { margin-top: 16px; width: fit-content; border-radius: 14px; border: 1px solid; padding: 10px 12px; font-size: 13px; font-weight: 750; }
    .verdict.good { border-color: #8ee2b4; background: var(--green-soft); color: #157347; }
    .verdict.warn { border-color: #efcd69; background: var(--amber-soft); color: #8a5b00; }
    .verdict.bad { border-color: #f3a4ae; background: var(--red-soft); color: #a3293b; }
    .card { border: 1px solid var(--line); border-radius: 18px; background: var(--panel-soft); padding: 15px; min-height: 112px; }
    .card.good { border-color: #8ee2b4; background: var(--green-soft); }
    .card.warn { border-color: #efcd69; background: var(--amber-soft); }
    .card.bad { border-color: #f3a4ae; background: var(--red-soft); }
    .label { color: var(--muted); font-size: 11px; font-weight: 850; letter-spacing: .12em; text-transform: uppercase; }
    .value { max-width: 100%; margin-top: 8px; overflow-wrap: anywhere; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: clamp(21px, 2vw, 28px); font-weight: 850; letter-spacing: -.035em; font-variant-numeric: tabular-nums; }
    .hint { color: var(--muted); font-size: 12px; margin-top: 8px; line-height: 1.35; }
    .bar { margin-top: 12px; height: 7px; border-radius: 999px; background: #e8eef6; overflow: hidden; }
    .bar > i { display: block; height: 100%; border-radius: inherit; background: currentColor; opacity: .72; }
    .matrix { display: grid; grid-template-columns: 82px 1fr 1fr; gap: 10px; }
    .axis, .matrixCell { border: 1px solid var(--line); border-radius: 14px; background: var(--panel-soft); padding: 12px; }
    .axis { display: grid; place-items: center; color: var(--muted); font-weight: 800; font-size: 12px; text-align: center; }
    .matrixCell { min-width: 0; }
    .matrixCell .value { font-size: clamp(18px, 1.65vw, 25px); line-height: 1.06; }
    .matrixValueRow { display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: 6px 12px; }
    .matrixShare { border: 1px solid rgba(117, 131, 154, .2); border-radius: 7px; background: rgba(255, 255, 255, .62); padding: 3px 6px; color: var(--muted); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 10px; font-weight: 800; }
    .matrixShareTrack { height: 4px; margin-top: 9px; overflow: hidden; border-radius: 999px; background: rgba(148, 163, 184, .2); }
    .matrixShareTrack i { display: block; height: 100%; border-radius: inherit; background: currentColor; opacity: .55; }
    .chartWrap { min-width: 0; overflow-x: auto; border: 1px solid var(--line); border-radius: 18px; background: linear-gradient(180deg, #f9fbff, #ffffff); padding: 12px; }
    svg { display: block; }
    .chartWrap svg, .compositionChartWrap svg { width: 100%; max-width: 100%; height: auto; }
    .trendStats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin-top: 12px; }
    .populationGrid { display: grid; grid-template-columns: 1fr; gap: 16px; margin-top: 16px; }
    .compositionLegend { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 10px 16px; color: var(--muted); font-size: 11px; font-weight: 800; }
    .compositionLegend span { display: inline-flex; align-items: center; gap: 6px; }
    .compositionLegend i { width: 10px; height: 10px; border-radius: 3px; }
    .compositionLegend .positive { background: var(--brand); }
    .compositionLegend .negative { background: #94a3b8; }
    .compositionBody { padding: 18px 0 0; }
    .compositionChartWrap { min-width: 0; overflow-x: auto; border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); background: var(--panel-soft); padding: 10px 12px 4px; }
    .compositionSummary { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); }
    .compositionStat { min-width: 0; padding: 14px 18px; border-left: 1px solid var(--line); }
    .compositionStat:first-child { border-left: 0; }
    .compositionStat .value { margin-top: 5px; font-size: 17px; }
    .compositionPair { display: flex; flex-wrap: wrap; gap: 4px 12px; margin-top: 5px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 13px; font-weight: 850; }
    .positiveText { color: var(--brand-strong); }
    .deltaUp { color: #158257; }
    .deltaDown { color: var(--red); }
    table { width: 100%; border-collapse: separate; border-spacing: 0; font-size: 12px; }
    th, td { border-bottom: 1px solid #e5ecf5; padding: 11px 12px; text-align: left; vertical-align: middle; }
    th { position: sticky; top: 0; background: #f8fafc; color: var(--muted); font-size: 10px; font-weight: 850; letter-spacing: .12em; text-transform: uppercase; z-index: 1; }
    tbody tr:nth-child(odd) td { background: rgba(248, 250, 252, .55); }
    .segmentCell { min-width: 280px; max-width: 460px; display: flex; flex-wrap: wrap; gap: 6px; }
    .segmentChip { max-width: 220px; display: inline-grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 6px; border: 1px solid rgba(168, 102, 45, .28); border-radius: 8px; background: #fff7ed; padding: 5px 8px; }
    .segmentKey { max-width: 90px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--brand-strong); font-size: 9px; font-weight: 850; letter-spacing: .1em; text-transform: uppercase; }
    .segmentValue { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11px; font-weight: 800; }
    .periodPill { display: inline-flex; max-width: 180px; border: 1px solid var(--line); border-radius: 8px; background: #f8fafc; padding: 5px 8px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-weight: 800; }
    .periodPill.general { border-color: rgba(168, 102, 45, .34); background: #fff7ed; color: var(--brand-strong); }
    .periodPill span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .metricCell { min-width: 104px; }
    .metricValue { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11px; font-weight: 800; }
    .cellBar { margin-top: 5px; height: 6px; border-radius: 999px; background: #ecf1f7; overflow: hidden; }
    .cellBar i { display: block; height: 100%; border-radius: inherit; background: var(--brand); }
    .tableWrap { max-height: 420px; overflow: auto; }
    .miniBar { display: grid; grid-template-columns: minmax(110px, 1fr) 70px; align-items: center; gap: 10px; }
    .miniTrack { height: 8px; border-radius: 999px; background: #ecf1f7; overflow: hidden; }
    .miniTrack i { display: block; height: 100%; border-radius: inherit; }
    .empty { border: 1px dashed var(--line); border-radius: 16px; padding: 28px; color: var(--muted); text-align: center; }
    @media (max-width: 1100px) { .dashboardGrid { grid-template-columns: minmax(0, 1fr) 248px; } .mainGrid { grid-template-columns: 1fr; } }
    @media (max-width: 920px) { .page { width: min(100% - 24px, 760px); margin-top: 12px; } .dashboardGrid, .toolbar, .kpiGrid, .populationGrid, .trendStats { grid-template-columns: 1fr; } .filterSidebar { position: static; max-height: none; grid-row: 1; } .heroTop { flex-direction: column; } .opsGrid { grid-template-columns: repeat(2, minmax(0, 1fr)); } .compositionSummary { grid-template-columns: 1fr 1fr; } .compositionStat:nth-child(3) { border-left: 0; border-top: 1px solid var(--line); } .compositionStat:nth-child(4) { border-top: 1px solid var(--line); } }
    @media (max-width: 560px) { .hero, .panelHeader, .panelBody { padding-left: 13px; padding-right: 13px; } .kpiGrid, .opsGrid, .compositionSummary { grid-template-columns: 1fr; } .matrix { grid-template-columns: 58px minmax(0, 1fr) minmax(0, 1fr); gap: 6px; } .axis, .matrixCell { padding: 8px; } .matrixCell .value { font-size: 16px; } .matrixShare { padding: 2px 4px; font-size: 8px; } .compositionStat { border-top: 1px solid var(--line); border-left: 0; } .compositionStat:first-child { border-top: 0; } }
    @page { size: Letter landscape; margin: 0.38in; }
    @media print {
      html, body {
        width: 100%;
        min-width: 0;
        background: #fff !important;
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
      }
      body { font-size: 11px; }
      .page { width: 100%; max-width: none; margin: 0; }
      .hero, .panel {
        border-radius: 12px;
        background: #fff;
        box-shadow: none;
      }
      .hero {
        padding: 17px;
        break-inside: avoid-page;
        page-break-inside: avoid;
      }
      .heroTop { flex-direction: row; gap: 15px; }
      .eyebrow { font-size: 10px; }
      h1 { margin-top: 4px; font-size: 30px; }
      .subtitle { margin-top: 6px; max-width: 720px; font-size: 10px; line-height: 1.4; }
      .stamp { min-width: 178px; border-radius: 11px; padding: 10px; font-size: 9px; }
      .stamp strong { font-size: 11px; }
      .verdict { margin-top: 9px; border-radius: 9px; padding: 8px 10px; font-size: 10px; }
      .dashboardGrid { display: block; margin-top: 10px; }
      .dashboardMain { display: block; }
      .filterSidebar, .action, .metricTabs { display: none !important; }
      .grid { gap: 9px; }
      .kpiGrid { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 9px; margin-top: 11px; }
      .mainGrid {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        gap: 9px;
        margin: 0;
        break-inside: avoid-page;
        page-break-inside: avoid;
      }
      .mainGrid > .panel {
        break-inside: avoid-page;
        page-break-inside: avoid;
      }
      .panelHeader { gap: 9px; padding: 12px 12px 0; }
      .panelTitle { font-size: 13px; }
      .panelHint { margin-top: 3px; font-size: 9px; }
      .panelBody { padding: 11px; }
      .badge { padding: 5px 7px; font-size: 9px; }
      .opsGrid { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
      .card {
        min-height: 0;
        border-radius: 10px;
        padding: 10px;
        break-inside: avoid-page;
        page-break-inside: avoid;
      }
      .label { font-size: 8px; }
      .value {
        margin-top: 4px;
        overflow-wrap: normal;
        word-break: normal;
        font-size: 17px;
        line-height: 1.05;
      }
      .hint { margin-top: 5px; font-size: 8px; line-height: 1.3; }
      .bar { height: 4px; margin-top: 6px; }
      .matrix { grid-template-columns: 58px minmax(0, 1fr) minmax(0, 1fr); gap: 6px; }
      .axis, .matrixCell { border-radius: 9px; padding: 9px; }
      .axis { font-size: 9px; }
      .matrixCell .value { font-size: 16px; }
      .matrixValueRow { gap: 4px 8px; }
      .matrixShare { padding: 2px 5px; font-size: 8px; }
      .matrixShareTrack { height: 3px; margin-top: 5px; }
      #trendPanel {
        margin-top: 0 !important;
        break-before: page;
        page-break-before: always;
        break-inside: avoid-page;
        page-break-inside: avoid;
      }
      .chartWrap, .compositionChartWrap {
        overflow: hidden;
        border-radius: 11px;
        padding: 8px;
      }
      .chartWrap svg, .compositionChartWrap svg {
        min-width: 0 !important;
        max-height: 92mm;
      }
      .trendStats {
        grid-template-columns: repeat(4, minmax(0, 1fr));
        gap: 8px;
        margin-top: 8px;
      }
      .trendStats .card { min-height: 0; }
      .populationGrid { display: block; margin-top: 0; }
      .populationGrid > .panel {
        margin: 0;
        break-inside: avoid-page;
        page-break-inside: avoid;
      }
      .populationGrid > .panel:first-child { margin-top: 9px; }
      .populationGrid > #compositionPanel {
        margin-top: 0;
        break-before: page;
        page-break-before: always;
      }
      .compositionBody { padding-top: 8px; }
      .compositionSummary { grid-template-columns: repeat(4, minmax(0, 1fr)); }
      .compositionStat { padding: 8px 10px; }
      .compositionStat .value { font-size: 12px; }
      .compositionPair { font-size: 9px; }
      #comparisonPanel {
        margin-top: 0 !important;
        overflow: visible;
        break-before: page;
        page-break-before: always;
        break-inside: auto;
        page-break-inside: auto;
      }
      #comparisonPanel .panelHeader {
        break-after: avoid-page;
        page-break-after: avoid;
      }
      .tableWrap { max-height: none; overflow: visible; }
      table { font-size: 8px; }
      thead { display: table-header-group; }
      th {
        position: static;
        font-size: 7px;
      }
      th, td { padding: 5px 6px; }
      tr {
        break-inside: avoid-page;
        page-break-inside: avoid;
      }
      .segmentCell { min-width: 0; max-width: none; gap: 3px; }
      .segmentChip { max-width: 130px; gap: 3px; padding: 3px 4px; }
      .segmentKey, .segmentValue { font-size: 7px; }
      .periodPill { max-width: 115px; padding: 3px 5px; font-size: 8px; }
      .metricCell { min-width: 62px; }
      .metricValue { font-size: 8px; }
      .cellBar { height: 3px; margin-top: 3px; }
    }
  </style>
</head>
<body>
  <main class="page">
    <section class="hero">
      <div class="heroTop">
        <div>
          <div class="eyebrow">Dagflow · Model Backtesting</div>
          <h1>${safeReportName}</h1>
          <p class="subtitle">Reporte interactivo exportado desde Dagflow. Permite revisar métricas generales, segmentos, tendencia por período y matriz de confusión sin depender de la aplicación.</p>
          <div id="verdict" class="verdict"></div>
        </div>
        <div class="stamp">
          Generado
          <strong>${generatedAt}</strong>
          <div style="margin-top:8px">Fuente: cache del flujo</div>
          <button class="action primary" style="width:100%;margin-top:12px" type="button" onclick="window.print()">Imprimir / PDF</button>
        </div>
      </div>
      <div class="grid kpiGrid" id="kpis"></div>
    </section>

    <div class="dashboardGrid">
    <div class="dashboardMain">
    <section class="grid mainGrid">
      <div class="panel" id="matrixPanel">
        <div class="panelHeader">
          <div>
            <div class="panelTitle">Indicadores operativos</div>
            <div class="panelHint">Métricas accionables del corte seleccionado.</div>
          </div>
          <span class="badge" id="scopeBadge">General</span>
        </div>
        <div class="panelBody grid opsGrid" id="operationalMetrics"></div>
      </div>
      <div class="panel">
        <div class="panelHeader">
          <div>
            <div class="panelTitle">Matriz de confusión</div>
            <div class="panelHint" id="matrixScope">General</div>
          </div>
          <span class="badge" id="matrixTotal">0 casos</span>
        </div>
        <div class="panelBody"><div class="matrix" id="matrix"></div></div>
      </div>
    </section>

    <section class="panel" id="trendPanel" style="margin-top:16px">
      <div class="panelHeader">
        <div>
          <div class="panelTitle">Tendencia por período</div>
          <div class="panelHint" id="trendHint">Evolución de AUC.</div>
        </div>
        <div class="panelHeaderActions metricTabs" id="metricTabs"></div>
      </div>
      <div class="panelBody">
        <div class="chartWrap" id="trendChart"></div>
        <div class="trendStats" id="trendStats"></div>
      </div>
    </section>

    <section class="populationGrid" id="populationPanel">
      <div class="panel">
        <div class="panelHeader"><div><div class="panelTitle">Registros por período</div><div class="panelHint">Cobertura de la población analizada en cada fecha.</div></div></div>
        <div class="panelBody"><div class="chartWrap" id="volumeChart"></div><div class="trendStats" id="volumeStats"></div></div>
      </div>
      <div class="panel" id="compositionPanel">
        <div class="panelHeader">
          <div><div class="panelTitle">Composición del target</div><div class="panelHint">Evolución porcentual de clases y estabilidad de la población.</div></div>
          <div class="compositionLegend"><span><i class="positive"></i>Positivos</span><span><i class="negative"></i>Negativos</span><span class="badge" id="compositionAverage">Promedio positivo 0.0%</span></div>
        </div>
        <div class="panelBody compositionBody"><div class="compositionChartWrap" id="compositionChart"></div><div class="compositionSummary" id="compositionStats"></div></div>
      </div>
    </section>

    <section class="panel" id="comparisonPanel" style="margin-top:16px">
      <div class="panelHeader">
        <div>
          <div class="panelTitle" id="comparisonTitle">Comparativo</div>
          <div class="panelHint">Cruce entre período, segmento y métricas disponibles.</div>
        </div>
      </div>
      <div class="tableWrap"><table id="comparisonTable"></table></div>
    </section>
    </div>
    <aside class="filterSidebar" aria-label="Filtros del dashboard">
      <div class="filterSidebarTitle">Filtros del dashboard</div>
      <div class="filterSidebarHint" id="filterSidebarHint">Todas las dimensiones permanecen visibles. La selección activa se resalta sin ocultar las demás posibilidades.</div>
      <button type="button" id="compatibleOnlyToggle" class="compatibilityToggle" role="switch" aria-checked="false">
        <span><strong>Solo coincidentes</strong><small>Oculta opciones fuera del corte activo.</small></span>
        <span class="switchTrack" aria-hidden="true"></span>
      </button>
      <div class="toolbar">
        <div class="control stacked">
          <label for="periodSelect">Período</label>
          <select id="periodSelect"></select>
        </div>
        <div class="control stacked">
          <label>Segmentos</label>
          <div id="segmentControls" class="segmentControls"></div>
        </div>
      </div>
    </aside>
    </div>
  </main>

  <script>
    const REPORT = ${payload};
    const METRIC_LABELS = ${jsonForInlineScript(BACKTESTING_METRIC_LABELS)};
    const METRIC_HINTS = ${jsonForInlineScript(BACKTESTING_METRIC_HINTS)};
    const TREND_METRICS = ${jsonForInlineScript(BACKTESTING_TREND_METRICS)};
    const PRIMARY_METRICS = ${jsonForInlineScript(BACKTESTING_PRIMARY_METRICS)};
    const SECONDARY_METRICS = ${jsonForInlineScript(BACKTESTING_SECONDARY_METRICS)};
    const state = { segment: "__all__", segmentFilters: {}, period: "__all__", metric: "auc", compatibleOnly: false };
    const rawText = (value) => value == null || value === "" ? "" : String(value);
    const clean = (value) => value == null || value === "" ? "NULL" : String(value);
    const html = (value) => clean(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
    const isObj = (value) => value && typeof value === "object" && !Array.isArray(value);
    const rows = (value) => Array.isArray(value) ? value.filter(isObj) : [];
    const SEGMENT_TABLE_COLUMN = "__dagflow_segment_scope";
    const GENERAL_PERIOD_LABEL = "General";
    const CONFIGURED_PERIOD_COLUMN = rawText(REPORT.period_column).trim();
    const PERIOD_COLUMNS = Array.from(new Set([CONFIGURED_PERIOD_COLUMN, "period", "periodo", "fecha", "date"].filter(Boolean)));
    const CONFUSION_COLUMNS = ["tp", "fp", "tn", "fn"];
    const LEGACY_DECILE_COLUMNS = new Set(["decile", "lift", "gain"]);
    const SEGMENT_COLUMNS = Array.isArray(REPORT.segment_columns) ? REPORT.segment_columns.map((column) => clean(column).trim()).filter(Boolean) : [];
    const numeric = (value) => {
      if (typeof value === "number" && Number.isFinite(value)) return value;
      if (typeof value === "string" && value.trim()) {
        const parsed = Number(value);
        return Number.isFinite(parsed) ? parsed : null;
      }
      return null;
    };
    const metricValue = (key, value) => {
      const number = numeric(value);
      if (number === null) return clean(value);
      if (key.includes("rate")) return (number * 100).toFixed(2) + "%";
      if (key === "rows" || key === "tp" || key === "fp" || key === "tn" || key === "fn") return Math.round(number).toLocaleString("es-CO");
      if (Math.abs(number) >= 1000) {
        return number.toLocaleString("es-CO", { maximumFractionDigits: Number.isInteger(number) ? 0 : 2 });
      }
      return Number.isInteger(number) ? String(number) : number.toFixed(4).replace(/0+$/, "").replace(/\\.$/, "");
    };
    const progress = (value, scale = 1) => {
      const number = numeric(value);
      return Math.max(0, Math.min(100, ((number ?? 0) / scale) * 100));
    };
    const optionKey = (value) => clean(value) || "__empty_segment__";
    const optionLabel = (value) => clean(value) || "Sin segmento";
    const segmentParts = (row) => SEGMENT_COLUMNS
      .filter((column) => Object.prototype.hasOwnProperty.call(row || {}, column))
      .map((column) => ({ column, value: clean(row[column]) }));
    const segmentLabel = (row) => {
      const parts = segmentParts(row);
      if (parts.length) return parts.map((part) => part.column + ": " + part.value).join(" · ");
      return optionLabel(row?.group);
    };
    const segmentKey = (row) => optionKey(row?.group ?? segmentLabel(row));
    const periodValue = (row) => {
      if (!isObj(row)) return rawText(row).trim();
      for (const column of PERIOD_COLUMNS) {
        const value = rawText(row?.[column]).trim();
        if (value) return value;
      }
      return "";
    };
    const normalizePeriodRows = (tableRows, fallbackToGroup = false) => rows(tableRows).map((row) => {
      const period = periodValue(row) || (fallbackToGroup ? rawText(row.group).trim() : "");
      return period ? { ...row, period } : row;
    });
    const hasPeriodValue = (row) => Boolean(periodValue(row));
    const withSegmentScope = (tableRows) => tableRows.map((row) => ({
      ...row,
      ...(hasPeriodValue(row) ? {} : { period: GENERAL_PERIOD_LABEL }),
      [SEGMENT_TABLE_COLUMN]: segmentLabel(row),
    }));
    const columnLabel = (column) => column === SEGMENT_TABLE_COLUMN ? "Segmento" : column === "segment_level" ? "Nivel" : column === "segment_column" ? "Campo" : column === "segment_value" ? "Valor" : column === "parent_group" ? "Padre" : PERIOD_COLUMNS.includes(column) ? "Período" : (METRIC_LABELS[column] || column.replace(/_/g, " "));
    const renderSegmentCell = (row) => {
      const parts = segmentParts(row);
      if (!parts.length) return '<span class="metricValue">' + html(row[SEGMENT_TABLE_COLUMN] || "Sin segmento") + '</span>';
      return '<div class="segmentCell">' + parts.map((part) =>
        '<span class="segmentChip" title="' + html(part.column + ": " + part.value) + '"><span class="segmentKey">' + html(part.column) + '</span><span class="segmentValue">' + html(part.value) + '</span></span>'
      ).join("") + '</div>';
    };
    const renderValueCell = (column, raw) => {
      const lower = column.toLowerCase();
      if (PERIOD_COLUMNS.includes(lower)) {
        const label = clean(raw) || GENERAL_PERIOD_LABEL;
        return '<span class="periodPill ' + (label === GENERAL_PERIOD_LABEL ? "general" : "") + '"><span>' + html(label) + '</span></span>';
      }
      const number = numeric(raw);
      const label = number === null ? clean(raw) : metricValue(column, number);
      const showBar = number !== null && lower !== "rows" && lower !== "engine" && !CONFUSION_COLUMNS.includes(lower) && (PRIMARY_METRICS.includes(lower) || TREND_METRICS.includes(lower) || lower.includes("rate"));
      return '<div class="metricCell"><div class="metricValue">' + html(label) + '</div>' + (showBar ? '<div class="cellBar"><i style="width:' + progress(number, 1) + '%"></i></div>' : "") + '</div>';
    };
    const withoutNested = (row) => Object.fromEntries(
      Object.entries(row || {}).filter(([key, value]) => !LEGACY_DECILE_COLUMNS.has(key) && !isObj(value) && !Array.isArray(value))
    );
    const hasMetric = (row, key) => Object.prototype.hasOwnProperty.call(row || {}, key) && row[key] !== null && row[key] !== undefined && row[key] !== "";
    const flatten = (row) => {
      const confusion = isObj(row.confusion_matrix) ? row.confusion_matrix : {};
      return { ...withoutNested(row), tp: confusion.tp, fp: confusion.fp, tn: confusion.tn, fn: confusion.fn };
    };
    const segmentRows = rows(REPORT.metrics_by_segment).filter((row) => Object.prototype.hasOwnProperty.call(row, "group") || segmentParts(row).length);
    const segmentCascadeRows = rows(REPORT.metrics_by_segment_cascade);
    const periodSegmentCascadeRowsRaw = normalizePeriodRows(REPORT.metrics_by_period_segment_cascade);
    const segmentBreakdownRows = rows(REPORT.metrics_by_segment_breakdown);
    const periodSegmentBreakdownRowsRaw = normalizePeriodRows(REPORT.metrics_by_period_segment_breakdown);
    const hasSegmentCascade = segmentCascadeRows.length > 0;
    const hasSegmentFacets = segmentBreakdownRows.length > 0;
    const primarySegmentRows = hasSegmentFacets ? segmentBreakdownRows : hasSegmentCascade ? segmentCascadeRows : segmentRows;
    const hasSegmentBreakdown = hasSegmentFacets;
    const hasSegmentHierarchy = !hasSegmentCascade && !hasSegmentFacets && SEGMENT_COLUMNS.length > 1 && segmentRows.some((row) => SEGMENT_COLUMNS.every((column) => Object.prototype.hasOwnProperty.call(row, column)));
    const segmentValueKey = (value) => optionKey(value);
    const segmentValueLabel = (value) => clean(value) || "NULL";
    const breakdownRowsForColumn = (column) => segmentBreakdownRows
      .filter((row) => clean(row.segment_column) === column)
      .sort((left, right) => segmentValueLabel(left.segment_value).localeCompare(segmentValueLabel(right.segment_value), undefined, { numeric: true, sensitivity: "base" }));
    const segmentLevel = (row) => {
      const level = Number(row?.segment_level);
      return Number.isFinite(level) && level > 0 ? Math.floor(level) : 0;
    };
    const segmentFiltersFromCascadeRow = (row) => Object.fromEntries(
      SEGMENT_COLUMNS.slice(0, segmentLevel(row)).map((column) => [column, segmentValueKey(row[column])])
    );
    const selectedCascadeDepth = () => {
      let depth = 0;
      for (const column of SEGMENT_COLUMNS) {
        if (!state.segmentFilters[column]) break;
        depth += 1;
      }
      return depth;
    };
    const cascadeRowsForLevel = (level, respectSelection = true) => {
      const parentColumns = SEGMENT_COLUMNS.slice(0, Math.max(0, level - 1));
      return segmentCascadeRows
        .filter((row) => segmentLevel(row) === level)
        .filter((row) => !respectSelection || matchesSegmentFilters(row, state.segmentFilters, parentColumns))
        .sort((left, right) => segmentValueLabel(left.segment_value).localeCompare(segmentValueLabel(right.segment_value), undefined, { numeric: true, sensitivity: "base" }));
    };
    const segmentFiltersFromRow = (row) => Object.fromEntries(SEGMENT_COLUMNS.map((column) => [column, segmentValueKey(row[column])]));
    const matchesSegmentFilters = (row, filters, columns) => columns.every((column) => !filters[column] || segmentValueKey(row[column]) === filters[column]);
    const completeSegmentFilters = (filters) => {
      const activeColumns = SEGMENT_COLUMNS.filter((column) => filters[column]);
      const row = segmentRows.find((item) => matchesSegmentFilters(item, filters, activeColumns));
      return row ? segmentFiltersFromRow(row) : filters;
    };
    const segmentRowFromFilters = (filters) => {
      if (!SEGMENT_COLUMNS.length || !SEGMENT_COLUMNS.every((column) => filters[column])) return null;
      return segmentRows.find((row) => matchesSegmentFilters(row, filters, SEGMENT_COLUMNS)) || null;
    };
    const segmentRowForIndependentFilters = (filters) => {
      const activeColumns = SEGMENT_COLUMNS.filter((column) => filters[column]);
      if (!activeColumns.length) return null;
      if (activeColumns.length === 1) {
        const column = activeColumns[0];
        return segmentBreakdownRows.find((row) =>
          clean(row.segment_column) === column &&
          segmentValueKey(row.segment_value) === filters[column]
        ) || null;
      }
      if (activeColumns.length === SEGMENT_COLUMNS.length) return segmentRowFromFilters(filters);
      const prefixColumns = SEGMENT_COLUMNS.slice(0, activeColumns.length);
      if (prefixColumns.every((column, index) => activeColumns[index] === column)) {
        return segmentCascadeRows.find((row) =>
          segmentLevel(row) === activeColumns.length &&
          matchesSegmentFilters(row, filters, prefixColumns)
        ) || null;
      }
      return null;
    };
    const facetOptionState = (column, row) => {
      const key = segmentValueKey(row.segment_value);
      const candidateFilters = { ...state.segmentFilters, [column]: key };
      const matchingRows = segmentRows.filter((segmentRow) => matchesSegmentFilters(segmentRow, candidateFilters, SEGMENT_COLUMNS));
      const otherActiveColumns = SEGMENT_COLUMNS.filter((candidateColumn) => candidateColumn !== column && state.segmentFilters[candidateColumn]);
      return {
        active: state.segmentFilters[column] === key,
        compatible: state.segmentFilters[column] === key || !segmentRows.length || matchingRows.length > 0,
        count: otherActiveColumns.length
          ? matchingRows.reduce((total, segmentRow) => total + (numeric(segmentRow.rows) || 0), 0)
          : numeric(row.rows),
        combinations: otherActiveColumns.length ? matchingRows.length : 0,
      };
    };
    const applyIndependentSegmentFilters = (filters) => {
      const row = segmentRowForIndependentFilters(filters);
      state.segmentFilters = filters;
      state.segment = Object.keys(filters).length ? (row ? segmentKey(row) : "__unavailable__") : "__all__";
      render();
    };
    const chooseSegmentFacet = (column, valueKey) => {
      const filters = { ...state.segmentFilters };
      if (filters[column] === valueKey) delete filters[column];
      else filters[column] = valueKey;
      applyIndependentSegmentFilters(filters);
    };
    const segmentDimensionOptions = (columnIndex, respectSelection = true) => {
      const previousColumns = SEGMENT_COLUMNS.slice(0, columnIndex);
      const column = SEGMENT_COLUMNS[columnIndex];
      const optionMap = new Map();
      segmentRows
        .filter((row) => !respectSelection || matchesSegmentFilters(row, state.segmentFilters, previousColumns))
        .forEach((row) => {
          const key = segmentValueKey(row[column]);
          const current = optionMap.get(key);
          optionMap.set(key, { key, label: segmentValueLabel(row[column]), count: (current?.count || 0) + 1 });
        });
      return Array.from(optionMap.values()).sort((left, right) => left.label.localeCompare(right.label, undefined, { numeric: true, sensitivity: "base" }));
    };
    const segmentDimensionOptionCompatible = (column, key) => segmentRows.some((row) =>
      segmentValueKey(row[column]) === key &&
      SEGMENT_COLUMNS.every((candidateColumn) =>
        candidateColumn === column ||
        !state.segmentFilters[candidateColumn] ||
        segmentValueKey(row[candidateColumn]) === state.segmentFilters[candidateColumn]
      )
    );
    const chooseSegmentDimension = (columnIndex, valueKey) => {
      const column = SEGMENT_COLUMNS[columnIndex];
      const preferred = { ...state.segmentFilters, [column]: valueKey };
      const preferredRow = segmentRows.find((row) => matchesSegmentFilters(row, preferred, SEGMENT_COLUMNS));
      const prefix = Object.fromEntries(
        SEGMENT_COLUMNS.slice(0, columnIndex)
          .filter((previousColumn) => state.segmentFilters[previousColumn])
          .map((previousColumn) => [previousColumn, state.segmentFilters[previousColumn]])
      );
      const prefixCandidate = { ...prefix, [column]: valueKey };
      const prefixRow = segmentRows.find((row) => matchesSegmentFilters(row, prefixCandidate, SEGMENT_COLUMNS));
      const compatible = preferredRow ? preferred : prefixRow ? prefixCandidate : { [column]: valueKey };
      const completed = completeSegmentFilters({ ...compatible, [column]: valueKey });
      const row = segmentRowFromFilters(completed);
      state.segmentFilters = completed;
      state.segment = row ? segmentKey(row) : "__all__";
      render();
    };
    const chooseCascadeRow = (row) => {
      state.segment = segmentKey(row);
      state.segmentFilters = segmentFiltersFromCascadeRow(row);
      render();
    };
    const segmentOptions = Array.from(new Map(primarySegmentRows.map((row) => [segmentKey(row), { key: segmentKey(row), label: segmentLabel(row) }])).values());
    const periodRowsRaw = normalizePeriodRows(REPORT.metrics_by_period, true);
    const periodSegmentRowsRaw = normalizePeriodRows(REPORT.metrics_by_period_segment);
    const periodRows = periodRowsRaw.map(flatten);
    const periodSegmentRows = periodSegmentRowsRaw.map(flatten);
    const periodSegmentCascadeRows = periodSegmentCascadeRowsRaw.map(flatten);
    const periodSegmentBreakdownRows = periodSegmentBreakdownRowsRaw.map(flatten);
    const periodOptions = Array.from(new Map([...periodRowsRaw, ...periodSegmentRowsRaw, ...periodSegmentCascadeRowsRaw, ...periodSegmentBreakdownRowsRaw].filter(hasPeriodValue).map((row) => [periodKey(row), { key: periodKey(row), label: periodLabel(row) }])).values())
      .sort((left, right) => left.label.localeCompare(right.label, undefined, { numeric: true, sensitivity: "base" }));
    function selectedSegmentRow() {
      if (hasSegmentFacets) return segmentRowForIndependentFilters(state.segmentFilters);
      return state.segment === "__all__" ? null : primarySegmentRows.find((row) => segmentKey(row) === state.segment) || null;
    }
    function selectedSegmentIsCascade() {
      const segment = selectedSegmentRow();
      return !!(segment && segmentLevel(segment));
    }
    function selectedSegmentIsBreakdown() {
      const segment = selectedSegmentRow();
      return !!(segment && rawText(segment.segment_column).trim());
    }
    function periodRowMatchesCurrentSegment(row) {
      const activeColumns = SEGMENT_COLUMNS.filter((column) => state.segmentFilters[column]);
      if (activeColumns.length) {
        return matchesSegmentFilters(row, state.segmentFilters, activeColumns);
      }
      return state.segment === "__all__" || segmentKey(row) === state.segment;
    }
    function periodOptionsForCurrentScope() {
      const segment = selectedSegmentRow();
      const sourceRows = segment
        ? selectedSegmentIsCascade()
          ? periodSegmentCascadeRowsRaw
          : selectedSegmentIsBreakdown()
            ? periodSegmentBreakdownRowsRaw
            : periodSegmentRowsRaw
        : periodRowsRaw;
      const availableKeys = new Set(
        sourceRows
          .filter((row) => !segment || periodRowMatchesCurrentSegment(row))
          .filter(hasPeriodValue)
          .map(periodKey)
      );
      return periodOptions.filter((option) => availableKeys.has(option.key));
    }
    function selectedPeriodRow() {
      if (state.period === "__all__") return null;
      const segment = selectedSegmentRow();
      if (segment) {
        const sourceRows = selectedSegmentIsCascade()
          ? periodSegmentCascadeRowsRaw
          : selectedSegmentIsBreakdown()
            ? periodSegmentBreakdownRowsRaw
            : periodSegmentRowsRaw;
        return sourceRows.find((row) => periodRowMatchesCurrentSegment(row) && periodKey(row) === state.period) || null;
      }
      return periodRowsRaw.find((row) => periodKey(row) === state.period) || null;
    }
    function currentSummary() {
      if (state.period !== "__all__") return selectedPeriodRow() || {};
      return selectedSegmentRow() || (isObj(REPORT.summary) ? REPORT.summary : {});
    }
    function currentConfusion() {
      const period = selectedPeriodRow();
      if (state.period !== "__all__") return period && isObj(period.confusion_matrix) ? period.confusion_matrix : {};
      if (period && isObj(period.confusion_matrix)) return period.confusion_matrix;
      const segment = selectedSegmentRow();
      if (segment && isObj(segment.confusion_matrix)) return segment.confusion_matrix;
      return isObj(REPORT.confusion_matrix) ? REPORT.confusion_matrix : {};
    }
    function currentTrendRows() {
      if (!Object.keys(state.segmentFilters).length && state.segment === "__all__") return periodRows;
      const segment = selectedSegmentRow();
      if (!segment) return [];
      const sourceRows = selectedSegmentIsCascade()
        ? periodSegmentCascadeRows
        : selectedSegmentIsBreakdown()
          ? periodSegmentBreakdownRows
          : periodSegmentRows;
      const scoped = sourceRows.filter(periodRowMatchesCurrentSegment);
      return scoped.length ? scoped : periodRows;
    }
    function scopeLabel() {
      const segment = selectedSegmentRow();
      const scopeSegmentLabel = segment ? "Segmento · " + segmentLabel(segment) : "General";
      if (state.period === "__all__") return scopeSegmentLabel;
      const period = periodOptions.find((option) => option.key === state.period)?.label || state.period;
      return scopeSegmentLabel + " · " + period;
    }
    function trendScopeLabel() {
      const segment = selectedSegmentRow();
      return segment ? "Segmento · " + segmentLabel(segment) : "General";
    }
    function tone(key, value) {
      const number = numeric(value);
      const lower = key.toLowerCase();
      if (number === null) return "";
      const strong = ["auc", "precision", "recall", "f1_score", "accuracy"].includes(lower);
      if (strong) return number >= .8 ? "good" : number >= .65 ? "warn" : "bad";
      if (lower === "gini") return number >= .6 ? "good" : number >= .35 ? "warn" : "bad";
      if (lower === "ks") return number >= .45 ? "good" : number >= .25 ? "warn" : "bad";
      return "";
    }
    function renderMetricCard(key, value, prominent = false) {
      const bar = numeric(value) !== null && key !== "rows" && key !== "engine"
        ? '<div class="bar"><i style="width:' + progress(value, 1) + '%"></i></div>'
        : "";
      return '<div class="card ' + tone(key, value) + '"><div class="label">' + html(METRIC_LABELS[key] || key.replace(/_/g, " ")) + '</div><div class="value">' + html(metricValue(key, value)) + '</div>' + (METRIC_HINTS[key] ? '<div class="hint">' + html(METRIC_HINTS[key]) + '</div>' : "") + bar + '</div>';
    }
    function renderVerdict(summary) {
      const auc = numeric(summary.auc);
      const ks = numeric(summary.ks);
      const hasAuc = auc !== null;
      const hasKs = ks !== null;
      const hasSignalMetric = hasAuc || hasKs;
      const cls = hasSignalMetric && (!hasAuc || auc >= .8) && (!hasKs || ks >= .35)
        ? "good"
        : (hasAuc && auc >= .65) || (hasKs && ks >= .25)
          ? "warn"
          : "bad";
      const text = cls === "good" ? "Modelo sólido · Separación y ranking en buen nivel." : cls === "warn" ? "Revisar calibración · Hay señal útil, pero conviene revisar cortes y estabilidad." : "Requiere atención · Las métricas principales están bajas para uso operativo.";
      document.getElementById("verdict").className = "verdict " + cls;
      document.getElementById("verdict").textContent = text;
    }
    function renderSegmentSelect() {
      const target = document.getElementById("segmentControls");
      if (!target) return;
      if (!segmentOptions.length) {
        target.innerHTML = '<div class="empty" style="padding:12px">Sin segmentos.</div>';
        return;
      }
      if (!hasSegmentFacets && hasSegmentCascade) {
        target.innerHTML =
          '<button type="button" class="segmentReset ' + (state.segment === "__all__" ? "active" : "") + '" id="segmentReset">Todo</button>' +
          SEGMENT_COLUMNS.map((column, index) => {
            const selectedValue = state.segmentFilters[column] || "";
            const pathColumns = SEGMENT_COLUMNS.slice(0, index + 1);
            const options = cascadeRowsForLevel(index + 1, false).filter((row) =>
              !state.compatibleOnly || matchesSegmentFilters(row, state.segmentFilters, pathColumns)
            );
            return '<div class="segmentPick"><span>Segmento ' + (index + 1) + ' · ' + html(column) + '</span><select data-cascade-index="' + index + '"><option value="">Elegir</option>' + options.map((row) => {
              const value = segmentValueKey(row.segment_value);
              const parents = segmentParts(row).slice(0, Math.max(0, index)).map((part) => part.value).join(" › ");
              return '<option value="' + html(segmentKey(row)) + '"' + (selectedValue === value && matchesSegmentFilters(row, state.segmentFilters, SEGMENT_COLUMNS.slice(0, index + 1)) ? " selected" : "") + '>' + html(segmentValueLabel(row.segment_value)) + (parents ? ' · ' + html(parents) : '') + ' · ' + html(metricValue("rows", row.rows)) + '</option>';
            }).join("") + '</select></div>';
          }).join("");
        document.getElementById("segmentReset")?.addEventListener("click", () => {
          state.segment = "__all__";
          state.segmentFilters = {};
          render();
        });
        target.querySelectorAll("[data-cascade-index]").forEach((select) => {
          select.addEventListener("change", () => {
            const row = segmentCascadeRows.find((item) => segmentKey(item) === select.value);
            if (!row) {
              state.segment = "__all__";
              state.segmentFilters = {};
              render();
              return;
            }
            chooseCascadeRow(row);
          });
        });
        return;
      }
      if (hasSegmentBreakdown) {
        target.innerHTML =
          '<button type="button" class="segmentReset ' + (!Object.keys(state.segmentFilters).length ? "active" : "") + '" id="segmentReset">Todo</button>' +
          SEGMENT_COLUMNS.map((column, index) => {
            const selectedValue = state.segmentFilters[column] || "";
            const options = breakdownRowsForColumn(column).filter((row) =>
              !state.compatibleOnly || facetOptionState(column, row).compatible
            );
            return '<div class="segmentPick"><span>Segmento ' + (index + 1) + ' · ' + html(column) + '</span><select data-breakdown-column="' + html(column) + '"><option value="">Todos</option>' + options.map((row) => {
              const key = segmentValueKey(row.segment_value);
              const optionState = facetOptionState(column, row);
              const selected = selectedValue === key ? " selected" : "";
              const disabled = !optionState.compatible ? " disabled" : "";
              const detail = optionState.combinations ? " · " + optionState.combinations + " compatibles" : "";
              return '<option value="' + html(key) + '"' + selected + disabled + '>' + html(segmentValueLabel(row.segment_value)) + ' · ' + html(metricValue("rows", optionState.count)) + detail + '</option>';
            }).join("") + '</select></div>';
          }).join("");
        document.getElementById("segmentReset")?.addEventListener("click", () => {
          state.segment = "__all__";
          state.segmentFilters = {};
          render();
        });
        target.querySelectorAll("[data-breakdown-column]").forEach((select) => {
          select.addEventListener("change", () => {
            const column = select.getAttribute("data-breakdown-column") || "";
            const filters = { ...state.segmentFilters };
            if (select.value) filters[column] = select.value;
            else delete filters[column];
            applyIndependentSegmentFilters(filters);
          });
        });
        return;
      }
      if (!hasSegmentHierarchy) {
        target.innerHTML = '<select id="segmentSelect"><option value="__all__">General</option>' + segmentOptions.map((option) => '<option value="' + html(option.key) + '">' + html(option.label) + '</option>').join("") + '</select>';
        const select = document.getElementById("segmentSelect");
        select.value = state.segment;
        select.onchange = () => {
          state.segment = select.value;
          state.segmentFilters = {};
          render();
        };
        return;
      }
      target.innerHTML =
        '<button type="button" class="segmentReset ' + (state.segment === "__all__" ? "active" : "") + '" id="segmentReset">General</button>' +
        SEGMENT_COLUMNS.map((column, index) => {
          const selectedValue = state.segmentFilters[column] || "";
          const options = segmentDimensionOptions(index, false).filter((option) =>
            !state.compatibleOnly || segmentDimensionOptionCompatible(column, option.key)
          );
          return '<div class="segmentPick"><span>Segmento ' + (index + 1) + ' · ' + html(column) + '</span><select data-segment-index="' + index + '"><option value="">Elegir</option>' + options.map((option) => '<option value="' + html(option.key) + '"' + (selectedValue === option.key ? " selected" : "") + '>' + html(option.label) + ' · ' + option.count + '</option>').join("") + '</select></div>';
        }).join("");
      document.getElementById("segmentReset")?.addEventListener("click", () => {
        state.segment = "__all__";
        state.segmentFilters = {};
        render();
      });
      target.querySelectorAll("[data-segment-index]").forEach((select) => {
        select.addEventListener("change", () => {
          const index = Number(select.getAttribute("data-segment-index") || 0);
          const value = select.value || "";
          if (!value) {
            state.segment = "__all__";
            state.segmentFilters = {};
            render();
            return;
          }
          chooseSegmentDimension(index, value);
        });
      });
    }
    function renderPeriodSelect() {
      const select = document.getElementById("periodSelect");
      const scopedOptions = periodOptionsForCurrentScope();
      if (state.period !== "__all__" && !periodOptions.some((option) => option.key === state.period)) {
        state.period = "__all__";
      }
      const scopedKeys = new Set(scopedOptions.map((option) => option.key));
      const hasSegmentFilters = Object.keys(state.segmentFilters).length > 0 || state.segment !== "__all__";
      const visibleOptions = state.compatibleOnly && hasSegmentFilters ? scopedOptions : periodOptions;
      select.innerHTML = '<option value="__all__">Todos los períodos</option>' + visibleOptions.map((option) =>
        '<option value="' + html(option.key) + '" data-compatible="' + (scopedKeys.has(option.key) ? "true" : "false") + '">' + html(option.label) + '</option>'
      ).join("");
      select.value = state.period;
      select.onchange = () => { state.period = select.value; render(); };
    }
    function renderCompatibilityToggle() {
      const toggle = document.getElementById("compatibleOnlyToggle");
      if (!toggle) return;
      toggle.classList.toggle("active", state.compatibleOnly);
      toggle.setAttribute("aria-checked", state.compatibleOnly ? "true" : "false");
      toggle.onclick = () => {
        state.compatibleOnly = !state.compatibleOnly;
        render();
      };
      const hint = document.getElementById("filterSidebarHint");
      if (hint) {
        hint.textContent = state.compatibleOnly
          ? "Solo se muestran posibilidades compatibles con el corte activo."
          : "Todas las dimensiones permanecen visibles. La selección activa se resalta sin ocultar las demás posibilidades.";
      }
    }
    function renderMetricTabs() {
      const available = TREND_METRICS.filter((metric) => currentTrendRows().some((row) => numeric(row[metric]) !== null));
      if (!available.includes(state.metric)) state.metric = available[0] || "auc";
      document.getElementById("trendPanel").hidden = available.length === 0;
      document.getElementById("metricTabs").innerHTML = available.map((metric) =>
        '<button type="button" class="' + (state.metric === metric ? "active" : "") + '" data-metric="' + html(metric) + '">' + html(METRIC_LABELS[metric] || metric) + '</button>'
      ).join("");
      document.querySelectorAll("[data-metric]").forEach((button) => button.addEventListener("click", () => {
        state.metric = button.getAttribute("data-metric") || "auc";
        render();
      }));
    }
    function renderMatrix(confusion) {
      const hasConfusion = isObj(confusion) && ["tp", "fp", "tn", "fn"].some((key) => hasMetric(confusion, key));
      document.getElementById("matrixPanel").hidden = !hasConfusion;
      if (!hasConfusion) return;
      const tp = numeric(confusion.tp) || 0, fp = numeric(confusion.fp) || 0, fn = numeric(confusion.fn) || 0, tn = numeric(confusion.tn) || 0;
      const total = tp + fp + fn + tn;
      const percentage = (value) => Math.max(0, Math.min(100, total > 0 ? (value / total) * 100 : 0));
      const matrixCell = (key, label, value, detail, className = "") => {
        const share = percentage(value);
        return '<div class="matrixCell ' + className + '" data-confusion-cell="' + key + '" data-confusion-percentage="' + share.toFixed(1) + '">' +
          '<div class="label">' + label + '</div>' +
          '<div class="matrixValueRow"><div class="value">' + value.toLocaleString("es-CO") + '</div><div class="matrixShare">' + share.toFixed(1).replace(".", ",") + '% del total</div></div>' +
          '<div class="matrixShareTrack" aria-hidden="true"><i style="width:' + share + '%"></i></div>' +
          '<div class="hint">' + detail + '</div></div>';
      };
      document.getElementById("matrixTotal").textContent = total.toLocaleString("es-CO") + " casos";
      document.getElementById("matrixScope").textContent = scopeLabel();
      document.getElementById("matrix").innerHTML =
        '<div></div><div class="axis">Pred 1</div><div class="axis">Pred 0</div>' +
        '<div class="axis">Real 1</div>' +
        matrixCell("tp", "TP", tp, "Real 1 / Pred 1", "good") +
        matrixCell("fn", "FN", fn, "Real 1 / Pred 0", "bad") +
        '<div class="axis">Real 0</div>' +
        matrixCell("fp", "FP", fp, "Real 0 / Pred 1", "warn") +
        matrixCell("tn", "TN", tn, "Real 0 / Pred 0");
    }
    function periodLabel(row) { return periodValue(row) || "Sin periodo"; }
    function periodKey(row) { return periodValue(row) || "__empty_period__"; }
    function renderTrend() {
      const metric = state.metric;
      const sorted = currentTrendRows().filter((row) => numeric(row[metric]) !== null).sort((a, b) => periodLabel(a).localeCompare(periodLabel(b), undefined, { numeric: true, sensitivity: "base" }));
      document.getElementById("trendHint").textContent = "Evolución de " + (METRIC_LABELS[metric] || metric) + " para " + trendScopeLabel().toLowerCase() + ".";
      if (!sorted.length) {
        document.getElementById("trendChart").innerHTML = '<div class="empty">No hay períodos con la métrica seleccionada.</div>';
        document.getElementById("trendStats").innerHTML = "";
        return;
      }
      const values = sorted.map((row) => numeric(row[metric]) || 0);
      const latest = values[values.length - 1];
      const previous = values.length > 1 ? values[values.length - 2] : null;
      const delta = previous == null ? null : latest - previous;
      const width = Math.max(1080, sorted.length * 104 + 110), height = 310;
      const responsiveMinWidth = sorted.length > 18 ? Math.min(width, sorted.length * 72 + 110) : 0;
      const pad = { left: 66, right: 28, top: 36, bottom: 88 };
      const min = Math.min(...values, 0), max = Math.max(...values, 1), span = Math.max(.0001, max - min);
      const points = sorted.map((row, index) => {
        const x = sorted.length === 1
          ? pad.left + (width - pad.left - pad.right) / 2
          : pad.left + (index / (sorted.length - 1)) * (width - pad.left - pad.right);
        const value = numeric(row[metric]) || 0;
        const y = pad.top + (1 - (value - min) / span) * (height - pad.top - pad.bottom);
        return { x, y, value, label: periodLabel(row), key: periodKey(row) };
      });
      const line = points.map((point, index) => (index ? "L " : "M ") + point.x.toFixed(1) + " " + point.y.toFixed(1)).join(" ");
      const area = points.length > 1
        ? line + " L " + points[points.length - 1].x.toFixed(1) + " " + (height - pad.bottom) + " L " + points[0].x.toFixed(1) + " " + (height - pad.bottom) + " Z"
        : "";
      const selectedBand = points.filter((point) => state.period !== "__all__" && point.key === state.period).map((point) => {
        const x = Math.max(pad.left, point.x - 36);
        const bandWidth = Math.min(72, width - pad.right - x);
        return '<rect x="' + x + '" y="' + pad.top + '" width="' + bandWidth + '" height="' + (height - pad.top - pad.bottom) + '" rx="8" fill="#a8662d" opacity=".09"/>';
      }).join("");
      const ticks = Array.from({ length: 5 }, (_, i) => max - (i / 4) * span);
      document.getElementById("trendChart").innerHTML = '<svg viewBox="0 0 ' + width + ' ' + height + '" width="100%" preserveAspectRatio="xMinYMin meet" style="min-width:' + responsiveMinWidth + 'px" role="img" aria-label="Tendencia por período" data-period-count="' + sorted.length + '" data-series-color="brand-copper">' +
        '<defs><linearGradient id="fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stop-color="#a8662d" stop-opacity=".22"/><stop offset="100%" stop-color="#a8662d" stop-opacity=".02"/></linearGradient></defs>' +
        ticks.map((value) => { const y = pad.top + (1 - (value - min) / span) * (height - pad.top - pad.bottom); return '<line x1="' + pad.left + '" x2="' + (width - pad.right) + '" y1="' + y + '" y2="' + y + '" stroke="#d8e1ee" stroke-dasharray="4 8"/><text x="' + (pad.left - 12) + '" y="' + (y + 4) + '" text-anchor="end" fill="#75839a" font-size="11" font-weight="800">' + html(metricValue(metric, value)) + '</text>'; }).join("") +
        '<line x1="' + pad.left + '" x2="' + pad.left + '" y1="' + pad.top + '" y2="' + (height - pad.bottom) + '" stroke="#d8e1ee"/><line x1="' + pad.left + '" x2="' + (width - pad.right) + '" y1="' + (height - pad.bottom) + '" y2="' + (height - pad.bottom) + '" stroke="#d8e1ee"/>' +
        selectedBand + (area ? '<path d="' + area + '" fill="url(#fill)"/>' : '') + '<path d="' + line + '" fill="none" stroke="#a8662d" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>' +
        points.map((point) => { const active = state.period !== "__all__" && point.key === state.period; return '<g data-backtesting-period="' + html(point.key) + '" data-selected="' + (active ? 'true' : 'false') + '"><line x1="' + point.x + '" x2="' + point.x + '" y1="' + pad.top + '" y2="' + (height - pad.bottom) + '" stroke="#d8e1ee" stroke-dasharray="2 10"/><circle cx="' + point.x + '" cy="' + point.y + '" r="' + (active ? 7 : 5) + '" fill="' + (active ? '#7c451d' : '#a8662d') + '" stroke="#fff" stroke-width="2"/><text x="' + point.x + '" y="' + Math.max(16, point.y - 12) + '" text-anchor="middle" fill="#172033" font-size="11" font-weight="850">' + html(metricValue(metric, point.value)) + '</text><text x="' + point.x + '" y="' + (height - pad.bottom + 28) + '" transform="rotate(-35 ' + point.x + ' ' + (height - pad.bottom + 28) + ')" text-anchor="end" fill="#75839a" font-size="11" font-weight="800">' + html(point.label) + '</text></g>'; }).join("") +
        '<text x="' + pad.left + '" y="' + (pad.top - 14) + '" fill="#75839a" font-size="10" font-weight="850">VALOR</text><text x="' + (width - pad.right) + '" y="' + (height - 10) + '" text-anchor="end" fill="#75839a" font-size="10" font-weight="850">PERÍODO</text></svg>';
      const average = values.reduce((total, value) => total + value, 0) / values.length;
      document.getElementById("trendStats").innerHTML = renderMetricCard("ultimo_periodo", latest) + renderMetricCard("cambio_reciente", delta == null ? "NULL" : delta) + renderMetricCard("promedio_historico", average) + renderMetricCard("rango_observado", Math.max(...values) - Math.min(...values));
    }
    function renderPopulation() {
      const sorted = currentTrendRows().filter((row) => numeric(row.rows) !== null).sort((a, b) => periodLabel(a).localeCompare(periodLabel(b), undefined, { numeric: true, sensitivity: "base" }));
      document.getElementById("populationPanel").hidden = sorted.length === 0;
      if (!sorted.length) return;
      const values = sorted.map((row) => Math.max(0, numeric(row.rows) || 0));
      const max = Math.max(...values, 1), min = Math.min(...values), total = values.reduce((sum, value) => sum + value, 0);
      const average = total / values.length;
      const spread = max - min;
      const domainPadding = spread > 0 ? Math.max(spread * .16, max * .008) : Math.max(max * .04, 1);
      const domainMin = Math.max(0, min - domainPadding), domainMax = Math.max(domainMin + 1, max + domainPadding);
      const domainSpan = domainMax - domainMin;
      const width = Math.max(1080, sorted.length * 96 + 116), height = 280;
      const responsiveMinWidth = sorted.length > 18 ? Math.min(width, sorted.length * 68 + 116) : 0;
      const pad = { left: 76, right: 28, top: 40, bottom: 82 };
      const plotHeight = height - pad.top - pad.bottom, plotWidth = width - pad.left - pad.right;
      const volumePoints = sorted.map((row, index) => {
        const x = sorted.length === 1 ? pad.left + plotWidth / 2 : pad.left + (index / (sorted.length - 1)) * plotWidth;
        const value = values[index], y = pad.top + (1 - (value - domainMin) / domainSpan) * plotHeight;
        return { row, key: periodKey(row), label: periodLabel(row), value, x, y };
      });
      const volumeLine = volumePoints.map((point, index) => (index ? "L " : "M ") + point.x.toFixed(1) + " " + point.y.toFixed(1)).join(" ");
      document.getElementById("volumeChart").innerHTML = '<svg viewBox="0 0 ' + width + ' ' + height + '" width="100%" preserveAspectRatio="xMinYMin meet" style="min-width:' + responsiveMinWidth + 'px" role="img" aria-label="Registros por período" data-period-count="' + sorted.length + '" data-chart-type="line">' +
        [0, .5, 1].map((ratio) => { const value = domainMax - ratio * domainSpan, y = pad.top + ratio * plotHeight; return '<line x1="' + pad.left + '" x2="' + (width - pad.right) + '" y1="' + y + '" y2="' + y + '" stroke="#d8e1ee" stroke-dasharray="4 8"/><text x="' + (pad.left - 10) + '" y="' + (y + 4) + '" text-anchor="end" fill="#75839a" font-size="10" font-weight="800">' + html(metricValue("rows", value)) + '</text>'; }).join("") +
        volumePoints.map((point) => { const active = state.period !== "__all__" && point.key === state.period; return '<g data-backtesting-period="' + html(point.key) + '" data-selected="' + (active ? 'true' : 'false') + '">' + (active ? '<rect x="' + Math.max(pad.left, point.x - 32) + '" y="' + (pad.top - 16) + '" width="64" height="' + (plotHeight + 34) + '" rx="8" fill="#a8662d" opacity=".08"/>' : '') + '<line x1="' + point.x + '" x2="' + point.x + '" y1="' + pad.top + '" y2="' + (height - pad.bottom) + '" stroke="#d8e1ee" stroke-dasharray="2 10"/><text x="' + point.x + '" y="' + Math.max(16, point.y - 11) + '" text-anchor="middle" fill="#172033" font-size="9" font-weight="850">' + html(metricValue("rows", point.value)) + '</text><text x="' + point.x + '" y="' + (height - pad.bottom + 27) + '" transform="rotate(-35 ' + point.x + ' ' + (height - pad.bottom + 27) + ')" text-anchor="end" fill="' + (active ? '#7c451d' : '#75839a') + '" font-size="10" font-weight="800">' + html(point.label) + '</text></g>'; }).join("") +
        '<path d="' + volumeLine + '" fill="none" stroke="#0ea5e9" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" pointer-events="none"/>' +
        volumePoints.map((point) => { const active = state.period !== "__all__" && point.key === state.period; return '<circle cx="' + point.x + '" cy="' + point.y + '" r="' + (active ? 6 : 4.5) + '" fill="' + (active ? '#a8662d' : '#0ea5e9') + '" stroke="#fff" stroke-width="2" pointer-events="none"/>'; }).join("") + '</svg>';
      document.getElementById("volumeStats").innerHTML = renderMetricCard("registros_totales", total) + renderMetricCard("promedio_por_periodo", total / values.length);
      const composition = sorted.filter((row) => numeric(row.positive_rate) !== null || numeric(row.negative_rate) !== null);
      document.getElementById("compositionPanel").hidden = composition.length === 0;
      if (!composition.length) {
        document.getElementById("compositionChart").innerHTML = "";
        document.getElementById("compositionStats").innerHTML = "";
        return;
      }
      const compositionPoints = composition.map((row) => {
        const negativeRaw = numeric(row.negative_rate), positiveRaw = numeric(row.positive_rate);
        let positive = Math.max(0, Math.min(1, positiveRaw ?? (negativeRaw == null ? 0 : 1 - negativeRaw)));
        let negative = Math.max(0, Math.min(1, negativeRaw ?? 1 - positive));
        const rateTotal = positive + negative;
        if (rateTotal > 0 && Math.abs(rateTotal - 1) > .0001) { positive /= rateTotal; negative /= rateTotal; }
        return { row, key: periodKey(row), label: periodLabel(row), positive, negative };
      });
      const averagePositive = compositionPoints.reduce((sum, point) => sum + point.positive, 0) / compositionPoints.length;
      const minimumPositive = Math.min(...compositionPoints.map((point) => point.positive));
      const maximumPositive = Math.max(...compositionPoints.map((point) => point.positive));
      const compositionWidth = Math.max(1080, compositionPoints.length * 104 + 116), compositionHeight = 310;
      const compositionMinWidth = compositionPoints.length > 18
        ? Math.min(compositionWidth, compositionPoints.length * 72 + 116)
        : 0;
      const compositionPad = { left: 62, right: 28, top: 58, bottom: 60 };
      const compositionPlotHeight = compositionHeight - compositionPad.top - compositionPad.bottom;
      const compositionPlotWidth = compositionWidth - compositionPad.left - compositionPad.right;
      const compositionSlot = compositionPlotWidth / compositionPoints.length;
      const compositionBarWidth = Math.min(58, compositionSlot * .58);
      const compositionLine = compositionPoints.map((point, index) => {
        const x = compositionPad.left + index * compositionSlot + compositionSlot / 2;
        const y = compositionPad.top + (1 - point.positive) * compositionPlotHeight;
        return (index ? "L " : "M ") + x.toFixed(1) + " " + y.toFixed(1);
      }).join(" ");
      document.getElementById("compositionAverage").textContent = "Promedio positivo " + (averagePositive * 100).toFixed(1) + "%";
      document.getElementById("compositionChart").innerHTML = '<svg viewBox="0 0 ' + compositionWidth + ' ' + compositionHeight + '" width="100%" preserveAspectRatio="xMinYMin meet" style="min-width:' + compositionMinWidth + 'px" role="img" aria-label="Composición del target por período" data-period-count="' + compositionPoints.length + '" data-series-color="brand-copper">' +
        [0, .5, 1].map((ratio) => { const y = compositionPad.top + ratio * compositionPlotHeight, label = Math.round((1 - ratio) * 100); return '<line x1="' + compositionPad.left + '" x2="' + (compositionWidth - compositionPad.right) + '" y1="' + y + '" y2="' + y + '" stroke="#d8e1ee" ' + (ratio === .5 ? 'stroke-dasharray="4 7"' : '') + '/><text x="' + (compositionPad.left - 10) + '" y="' + (y + 4) + '" text-anchor="end" fill="#75839a" font-size="10" font-weight="800">' + label + '%</text>'; }).join("") +
        compositionPoints.map((point, index) => {
          const x = compositionPad.left + index * compositionSlot + (compositionSlot - compositionBarWidth) / 2;
          const positiveHeight = point.positive * compositionPlotHeight, negativeHeight = point.negative * compositionPlotHeight;
          const positiveY = compositionPad.top + compositionPlotHeight - positiveHeight;
          const active = state.period !== "__all__" && point.key === state.period;
          const negativeLabelInside = negativeHeight >= 26, positiveLabelInside = positiveHeight >= 26;
          const negativeLabelY = negativeLabelInside ? compositionPad.top + negativeHeight / 2 + 3 : compositionPad.top - 10;
          const positiveLabelY = positiveLabelInside ? positiveY + positiveHeight / 2 + 3 : compositionPad.top + compositionPlotHeight + 15;
          return '<g data-composition-period="' + html(point.key) + '" data-selected="' + (active ? 'true' : 'false') + '">' +
            (active ? '<rect x="' + (x - 12) + '" y="' + (compositionPad.top - 20) + '" width="' + (compositionBarWidth + 24) + '" height="' + (compositionPlotHeight + 46) + '" rx="9" fill="#a8662d" opacity=".08"/>' : '') +
            '<rect x="' + x + '" y="' + compositionPad.top + '" width="' + compositionBarWidth + '" height="' + negativeHeight + '" rx="5" fill="#94a3b8" opacity="' + (active ? 1 : .82) + '"/>' +
            '<rect x="' + x + '" y="' + positiveY + '" width="' + compositionBarWidth + '" height="' + positiveHeight + '" rx="5" fill="' + (active ? '#7c451d' : '#a8662d') + '"/>' +
            '<circle cx="' + (x + compositionBarWidth / 2) + '" cy="' + positiveY + '" r="' + (active ? 5 : 3.5) + '" fill="' + (active ? '#7c451d' : '#a8662d') + '" stroke="#fff" stroke-width="2"/>' +
            '<text x="' + (x + compositionBarWidth / 2) + '" y="' + negativeLabelY + '" text-anchor="middle" fill="' + (negativeLabelInside ? '#fff' : '#172033') + '" font-size="8.5" font-weight="850" data-composition-class="negative">N ' + (point.negative * 100).toFixed(1) + '%</text>' +
            '<text x="' + (x + compositionBarWidth / 2) + '" y="' + positiveLabelY + '" text-anchor="middle" fill="' + (positiveLabelInside ? '#fff' : '#7c451d') + '" font-size="8.5" font-weight="850" data-composition-class="positive">P ' + (point.positive * 100).toFixed(1) + '%</text>' +
            '<text x="' + (x + compositionBarWidth / 2) + '" y="' + (compositionHeight - 24) + '" text-anchor="middle" fill="' + (active ? '#7c451d' : '#75839a') + '" font-size="10" font-weight="800">' + html(point.label) + '</text>' +
            '<title>' + html(point.label + ' · ' + (point.positive * 100).toFixed(1) + '% positivos · ' + (point.negative * 100).toFixed(1) + '% negativos') + '</title></g>';
        }).join("") +
        '<path d="' + compositionLine + '" fill="none" stroke="#a8662d" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" opacity=".9" pointer-events="none"/></svg>';
      const selectedCompositionIndex = state.period === "__all__" ? -1 : compositionPoints.findIndex((point) => point.key === state.period);
      const focusedCompositionIndex = selectedCompositionIndex >= 0 ? selectedCompositionIndex : compositionPoints.length - 1;
      const focusedComposition = compositionPoints[focusedCompositionIndex];
      const previousComposition = focusedCompositionIndex > 0 ? compositionPoints[focusedCompositionIndex - 1] : null;
      const focusedDelta = previousComposition ? (focusedComposition.positive - previousComposition.positive) * 100 : null;
      const focusedActive = state.period !== "__all__" && focusedComposition.key === state.period;
      document.getElementById("compositionStats").innerHTML =
        '<div class="compositionStat" data-backtesting-period="' + html(focusedComposition.key) + '" data-selected="' + (focusedActive ? 'true' : 'false') + '"><div class="label">' + (focusedActive ? 'Período seleccionado' : 'Último período') + '</div><div class="value">' + html(focusedComposition.label) + '</div></div>' +
        '<div class="compositionStat" data-backtesting-period="' + html(focusedComposition.key) + '" data-selected="' + (focusedActive ? 'true' : 'false') + '"><div class="label">Composición observada</div><div class="compositionPair"><span class="positiveText">' + (focusedComposition.positive * 100).toFixed(1) + '% positivos</span><span>' + (focusedComposition.negative * 100).toFixed(1) + '% negativos</span></div></div>' +
        '<div class="compositionStat"><div class="label">Cambio vs. anterior</div><div class="value ' + (focusedDelta == null ? '' : focusedDelta >= 0 ? 'deltaUp' : 'deltaDown') + '">' + (focusedDelta == null ? 'Sin referencia' : (focusedDelta >= 0 ? '+' : '') + focusedDelta.toFixed(1) + ' p.p.') + '</div></div>' +
        '<div class="compositionStat"><div class="label">Rango positivo</div><div class="value">' + (minimumPositive * 100).toFixed(1) + '% – ' + (maximumPositive * 100).toFixed(1) + '%</div></div>';
    }
    function orderedColumns(tableRows) {
      const preferred = ["period", "periodo", "fecha", "date", SEGMENT_TABLE_COLUMN, "segment_level", "segment_column", "segment_value", "parent_group", "rows", "auc", "gini", "ks", "precision", "recall", "f1_score", "accuracy", "positive_rate", "negative_rate", "engine", "tp", "fp", "tn", "fn"];
      const hidden = new Set(["group", "confusion_matrix", ...LEGACY_DECILE_COLUMNS, ...SEGMENT_COLUMNS]);
      const seen = new Set(tableRows.flatMap((row) => Object.keys(row)));
      return preferred.filter((column) => seen.has(column) && !hidden.has(column)).concat(Array.from(seen).filter((column) => !preferred.includes(column) && !hidden.has(column)).sort());
    }
    function renderTable(id, tableRows, columns, barColumns = [], withIndex = false) {
      const target = document.getElementById(id);
      if (!tableRows.length || !columns.length) { target.innerHTML = '<tbody><tr><td><div class="empty">No hay filas para mostrar.</div></td></tr></tbody>'; return; }
      target.innerHTML = '<thead><tr>' + (withIndex ? '<th>#</th>' : '') + columns.map((column) => '<th>' + html(columnLabel(column)) + '</th>').join("") + '</tr></thead><tbody>' +
        tableRows.map((row, rowIndex) => '<tr>' + (withIndex ? '<td>' + (rowIndex + 1) + '</td>' : '') + columns.map((column) => {
          const raw = row[column];
          if (barColumns.includes(column)) {
            return '<td><div class="miniBar"><div class="miniTrack"><i style="width:' + progress(raw, 1) + '%;background:' + (column === "bad_rate" ? "#f07184" : "#31b06d") + '"></i></div><span>' + html(metricValue(column, raw)) + '</span></div></td>';
          }
          if (column === SEGMENT_TABLE_COLUMN) return '<td>' + renderSegmentCell(row) + '</td>';
          return '<td>' + renderValueCell(column, raw) + '</td>';
        }).join("") + '</tr>').join("") + '</tbody>';
    }
    function render() {
      renderCompatibilityToggle();
      renderSegmentSelect();
      renderPeriodSelect();
      renderMetricTabs();
      const summary = currentSummary();
      renderVerdict(summary);
      document.getElementById("scopeBadge").textContent = scopeLabel();
      const primary = PRIMARY_METRICS.filter((key) => hasMetric(summary, key));
      document.getElementById("kpis").innerHTML = primary.length
        ? primary.map((key) => renderMetricCard(key, summary[key], true)).join("")
        : '<div class="empty">No hay métricas principales seleccionadas para este reporte.</div>';
      const secondary = SECONDARY_METRICS.filter((key) => hasMetric(summary, key));
      document.getElementById("operationalMetrics").innerHTML = secondary.length
        ? secondary.map((key) => renderMetricCard(key, summary[key])).join("")
        : '<div class="empty">No hay indicadores operativos para este corte.</div>';
      renderMatrix(currentConfusion());
      renderTrend();
      renderPopulation();
      const aggregateSegmentRows = segmentRows.map(flatten);
      const aggregateCascadeRows = segmentCascadeRows.map(flatten);
      const aggregateBreakdownRows = segmentBreakdownRows.map(flatten);
      const selectedSegment = selectedSegmentRow();
      const selectedSegmentCascade = selectedSegmentIsCascade();
      const selectedSegmentBreakdown = !!(!selectedSegmentCascade && selectedSegment && rawText(selectedSegment.segment_column).trim());
      const cascadeRowsForActivePeriod = state.period === "__all__"
        ? aggregateCascadeRows
        : periodSegmentCascadeRows.filter((row) => periodKey(row) === state.period);
      const cascadeDepth = selectedSegmentCascade && selectedSegment ? segmentLevel(selectedSegment) : selectedCascadeDepth();
      const cascadeTableLevel = Math.min(Math.max(cascadeDepth + 1, 1), Math.max(SEGMENT_COLUMNS.length, 1));
      const cascadeParentColumns = SEGMENT_COLUMNS.slice(0, cascadeDepth);
      const selectedCascadeRows = selectedSegmentCascade
        ? cascadeRowsForActivePeriod.filter((row) => segmentKey(row) === state.segment)
        : [];
      const cascadeChildrenRows = hasSegmentCascade
        ? cascadeRowsForActivePeriod.filter((row) =>
          segmentLevel(row) === cascadeTableLevel &&
          matchesSegmentFilters(row, state.segmentFilters, cascadeParentColumns) &&
          segmentKey(row) !== state.segment
        )
        : [];
      const cascadeComparisonRows = [...selectedCascadeRows, ...cascadeChildrenRows];
      const hasActiveFacetFilters = hasSegmentFacets && Object.keys(state.segmentFilters).length > 0;
      const facetSourceRows = state.period === "__all__"
        ? aggregateSegmentRows
        : periodSegmentRows.filter((row) => periodKey(row) === state.period);
      const facetComparisonRows = facetSourceRows.filter((row) =>
        matchesSegmentFilters(row, state.segmentFilters, SEGMENT_COLUMNS)
      );
      const scopedAggregateRows = state.period === "__all__"
        ? state.segment === "__all__"
          ? [...aggregateBreakdownRows, ...aggregateSegmentRows]
           : (selectedSegmentBreakdown ? aggregateBreakdownRows : aggregateSegmentRows).filter((row) => segmentKey(row) === state.segment)
         : [];
      const scopedPeriodSegmentRows = state.segment === "__all__"
        ? [...periodSegmentBreakdownRows, ...periodSegmentRows]
        : (selectedSegmentBreakdown ? periodSegmentBreakdownRows : periodSegmentRows).filter((row) => periodRowMatchesCurrentSegment(row));
      const summaryRow = flatten(isObj(REPORT.summary) ? REPORT.summary : {});
      const comparisonBase = hasSegmentFacets
        ? hasActiveFacetFilters
          ? facetComparisonRows
          : (state.period === "__all__"
            ? aggregateBreakdownRows
            : periodSegmentBreakdownRows.filter((row) => periodKey(row) === state.period))
        : hasSegmentCascade
        ? cascadeComparisonRows
        : (periodSegmentRows.length || periodSegmentBreakdownRows.length)
          ? [...scopedAggregateRows, ...scopedPeriodSegmentRows]
          : periodRows.length
            ? [...(state.period === "__all__" ? [{ ...summaryRow, period: GENERAL_PERIOD_LABEL }] : []), ...periodRows]
            : scopedAggregateRows;
      const comparison = comparisonBase.filter((row) => state.period === "__all__" ? true : periodKey(row) === state.period);
      const comparisonHasSegments = hasSegmentFacets || hasSegmentCascade || periodSegmentRows.length > 0 || periodSegmentBreakdownRows.length > 0 || (!periodRows.length && (segmentRows.length > 0 || segmentBreakdownRows.length > 0));
      const comparisonRows = comparisonHasSegments ? withSegmentScope(comparison) : comparison;
      const columns = orderedColumns(comparisonRows);
      let comparisonTitle = "Comparativo por segmento";
      if (hasSegmentFacets) {
        comparisonTitle = hasActiveFacetFilters
          ? (state.period === "__all__" ? "Combinaciones del corte activo" : "Combinaciones del corte por período")
          : (state.period === "__all__" ? "Desagregación por segmento" : "Desagregación por segmento y período");
      } else if (hasSegmentCascade) {
        comparisonTitle = state.segment === "__all__"
          ? "Cascada de segmentos"
          : "Cascada de segmentos · " + scopeLabel().replace("Segmento · ", "");
      } else if (state.segment === "__all__") {
        comparisonTitle = periodSegmentRows.length || periodSegmentBreakdownRows.length
          ? (state.period === "__all__" ? "Desagregación y combinaciones de segmentos" : "Comparativo por período y segmento")
          : periodRows.length
            ? "Métricas por período"
            : "Comparativo por segmento";
      } else if (periodSegmentRows.length || periodSegmentBreakdownRows.length) {
        comparisonTitle = (state.period === "__all__" ? "Comparativo general y por período · " : "Comparativo por período · ") + scopeLabel().replace("Segmento · ", "");
      }
      document.getElementById("comparisonTitle").textContent = comparisonTitle;
      renderTable("comparisonTable", comparisonRows, columns, [], true);
    }
    render();
  </script>
</body>
</html>`;
}

function downloadBacktestingHtmlReport(report: Record<string, unknown>, reportName: string) {
  const normalizedName = reportName.trim() || "Reporte de backtesting";
  downloadHtmlDocument(
    buildBacktestingHtmlReport(report, { reportName: normalizedName }),
    `dagflow-backtesting-${reportFilenamePart(normalizedName)}`,
  );
}

function buildPsiHtmlReport(report: Record<string, unknown>) {
  const generatedAt = new Date().toLocaleString("es-CO", {
    timeZone: APP_TIME_ZONE,
    dateStyle: "medium",
    timeStyle: "short",
  });
  const payload = jsonForInlineScript(report);
  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Dagflow · Reporte PSI</title>
  <style>
    :root {
      color-scheme: light;
      --bg: #f6f8fb;
      --panel: #ffffff;
      --panel-soft: #f8fafc;
      --ink: #172033;
      --muted: #718096;
      --line: #d9e3f1;
      --brand: #2563eb;
      --brand-soft: #eaf1ff;
      --green: #21a76a;
      --green-soft: #eafaf1;
      --amber: #d89318;
      --amber-soft: #fff7df;
      --red: #df4960;
      --red-soft: #fff0f2;
      --shadow: 0 24px 80px rgba(18, 31, 54, .12);
      font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      color: var(--ink);
      background:
        radial-gradient(circle at 8% 0%, rgba(37, 99, 235, .16), transparent 340px),
        radial-gradient(circle at 86% 10%, rgba(33, 167, 106, .14), transparent 330px),
        var(--bg);
    }
    button, input, select { font: inherit; }
    button { cursor: pointer; }
    .page { width: min(1400px, calc(100% - 40px)); margin: 28px auto 52px; }
    .hero {
      border: 1px solid var(--line);
      border-radius: 28px;
      background: linear-gradient(135deg, rgba(255,255,255,.98), rgba(247,250,252,.92));
      box-shadow: var(--shadow);
      padding: 26px;
      overflow: hidden;
      position: relative;
    }
    .hero:after {
      content: "";
      position: absolute;
      inset: auto -80px -120px auto;
      width: 340px;
      height: 340px;
      border-radius: 999px;
      background: radial-gradient(circle, rgba(37, 99, 235, .14), transparent 62%);
      pointer-events: none;
    }
    .heroTop { position: relative; display: flex; align-items: flex-start; justify-content: space-between; gap: 22px; z-index: 1; }
    .eyebrow { color: var(--brand); font-size: 12px; font-weight: 900; letter-spacing: .18em; text-transform: uppercase; }
    h1 { margin: 8px 0 0; font-size: clamp(30px, 4.4vw, 52px); line-height: 1; letter-spacing: -.035em; }
    .subtitle { margin: 12px 0 0; max-width: 820px; color: var(--muted); font-size: 15px; line-height: 1.58; }
    .stamp { min-width: 230px; border: 1px solid var(--line); border-radius: 18px; background: rgba(255,255,255,.78); padding: 14px; color: var(--muted); font-size: 12px; backdrop-filter: blur(12px); }
    .stamp strong { display: block; margin-top: 4px; color: var(--ink); font-size: 15px; }
    .kpis { position: relative; z-index: 1; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin-top: 24px; }
    .card, .panel {
      border: 1px solid var(--line);
      border-radius: 20px;
      background: rgba(255,255,255,.9);
      box-shadow: 0 14px 44px rgba(18, 31, 54, .07);
    }
    .card { padding: 16px; }
    .label { color: var(--muted); font-size: 11px; font-weight: 900; letter-spacing: .14em; text-transform: uppercase; }
    .value { margin-top: 8px; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 30px; font-weight: 950; letter-spacing: -.03em; }
    .hint { margin-top: 6px; color: var(--muted); font-size: 12px; line-height: 1.45; }
    .toneStable { border-color: rgba(33, 167, 106, .45); background: linear-gradient(180deg, #fff, var(--green-soft)); }
    .toneWatch { border-color: rgba(216, 147, 24, .45); background: linear-gradient(180deg, #fff, var(--amber-soft)); }
    .toneAlert { border-color: rgba(223, 73, 96, .45); background: linear-gradient(180deg, #fff, var(--red-soft)); }
    .toneBrand { border-color: rgba(37, 99, 235, .35); background: linear-gradient(180deg, #fff, var(--brand-soft)); }
    .grid { display: grid; grid-template-columns: minmax(300px, .42fr) minmax(0, 1fr); gap: 16px; margin-top: 16px; }
    .panel { padding: 18px; }
    .panelHeader { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; margin-bottom: 16px; }
    h2 { margin: 0; font-size: 18px; letter-spacing: -.01em; }
    .panelHint { margin-top: 4px; color: var(--muted); font-size: 13px; line-height: 1.45; }
    .controls { display: grid; gap: 12px; }
    .control { border: 1px solid var(--line); border-radius: 14px; background: var(--panel-soft); padding: 10px 12px; }
    .control label { display: block; margin-bottom: 6px; color: var(--muted); font-size: 10px; font-weight: 900; letter-spacing: .14em; text-transform: uppercase; }
    select, input { width: 100%; border: 0; outline: 0; background: transparent; color: var(--ink); font-weight: 760; }
    .focusCards { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
    .miniCard { border: 1px solid var(--line); border-radius: 16px; background: var(--panel-soft); padding: 12px; }
    .miniCard strong { display: block; margin-top: 6px; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 21px; }
    .pill { display: inline-flex; align-items: center; justify-content: center; gap: 6px; border: 1px solid var(--line); border-radius: 999px; padding: 7px 10px; font-size: 12px; font-weight: 900; white-space: nowrap; }
    .pill.stable { border-color: rgba(33, 167, 106, .45); background: var(--green-soft); color: #147848; }
    .pill.watch { border-color: rgba(216, 147, 24, .45); background: var(--amber-soft); color: #8a5b08; }
    .pill.alert { border-color: rgba(223, 73, 96, .45); background: var(--red-soft); color: #a7293e; }
    .filters { display: flex; flex-wrap: wrap; gap: 8px; }
    .filterBtn { border: 1px solid var(--line); border-radius: 999px; background: var(--panel); color: var(--muted); padding: 8px 11px; font-size: 12px; font-weight: 900; }
    .filterBtn.active { border-color: var(--brand); background: var(--brand); color: white; }
    .chartWrap { min-height: 356px; overflow-x: auto; border: 1px solid var(--line); border-radius: 18px; background: linear-gradient(180deg, #ffffff, #f8fbff); padding: 12px; }
    .heatmap { overflow-x: auto; border: 1px solid var(--line); border-radius: 18px; background: var(--panel); }
    table { width: 100%; border-collapse: separate; border-spacing: 0; }
    th { position: sticky; top: 0; z-index: 1; background: #f4f7fb; color: var(--muted); font-size: 11px; font-weight: 950; letter-spacing: .12em; text-transform: uppercase; }
    th, td { border-bottom: 1px solid var(--line); padding: 10px; text-align: left; }
    tr:last-child td { border-bottom: 0; }
    .rowButton { border: 0; background: transparent; color: var(--ink); font-weight: 900; text-align: left; }
    .rowButton.active { color: var(--brand); }
    .cell { border-radius: 11px; padding: 9px 10px; text-align: center; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 12px; font-weight: 950; }
    .cell.stable { background: var(--green); color: white; }
    .cell.watch { background: #f5be43; color: #5c3a00; }
    .cell.alert { background: var(--red); color: white; }
    .twoCols { display: grid; grid-template-columns: 1.05fr .95fr; gap: 16px; margin-top: 16px; }
    .ranking { display: grid; gap: 10px; }
    .rankItem { border: 1px solid var(--line); border-radius: 16px; background: var(--panel-soft); padding: 12px; display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 12px; align-items: center; }
    .rankName { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-weight: 950; }
    .spark { width: 120px; height: 38px; }
    .periodCards { display: grid; gap: 10px; }
    .periodCard { border: 1px solid var(--line); border-radius: 16px; background: var(--panel-soft); padding: 12px; }
    .bar { height: 9px; overflow: hidden; border-radius: 999px; background: #e9eef6; }
    .bar i { display: block; height: 100%; border-radius: inherit; }
    .empty { border: 1px dashed var(--line); border-radius: 16px; padding: 28px; color: var(--muted); text-align: center; }
    @media (max-width: 980px) {
      .heroTop, .grid, .twoCols { grid-template-columns: 1fr; display: grid; }
      .kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .stamp { min-width: 0; }
    }
    @media (max-width: 640px) {
      .page { width: min(100% - 20px, 1400px); margin-top: 12px; }
      .hero, .panel { padding: 14px; border-radius: 18px; }
      .kpis, .focusCards { grid-template-columns: 1fr; }
    }
  </style>
</head>
<body>
  <main class="page">
    <section class="hero">
      <div class="heroTop">
        <div>
          <div class="eyebrow">Dagflow · Population Stability Index</div>
          <h1>Reporte PSI interactivo</h1>
          <p class="subtitle" id="verdictText">Explora la estabilidad de población por variable y periodo. El reporte es autosuficiente: puedes abrir este HTML sin tener Dagflow corriendo.</p>
        </div>
        <div class="stamp">
          Generado
          <strong>${generatedAt}</strong>
          <div style="margin-top:10px">Archivo exportado desde Dagflow Local</div>
        </div>
      </div>
      <div class="kpis" id="kpis"></div>
    </section>

    <section class="grid">
      <aside class="panel">
        <div class="panelHeader">
          <div>
            <h2>Diagnóstico por variable</h2>
            <div class="panelHint">Selecciona una variable para leer su tendencia PSI.</div>
          </div>
        </div>
        <div class="controls">
          <div class="control">
            <label for="columnSelect">Variable</label>
            <select id="columnSelect"></select>
          </div>
          <div class="focusCards">
            <div class="miniCard"><div class="label">Estado</div><div id="focusRisk" style="margin-top:8px"></div></div>
            <div class="miniCard"><div class="label">PSI actual</div><strong id="focusLatest">0</strong></div>
            <div class="miniCard"><div class="label">Pico</div><strong id="focusPeak">0</strong><div class="hint" id="focusPeakPeriod"></div></div>
            <div class="miniCard"><div class="label">Cambio</div><strong id="focusDelta">0</strong><div class="hint">vs periodo previo</div></div>
          </div>
        </div>
      </aside>

      <section class="panel">
        <div class="panelHeader">
          <div>
            <h2>Tendencia individual</h2>
            <div class="panelHint" id="chartHint">PSI de la variable contra el periodo anterior.</div>
          </div>
          <div class="filters">
            <span class="pill stable">OK &lt; 0.10</span>
            <span class="pill watch">Revisar 0.10-0.25</span>
            <span class="pill alert">Alerta &gt;= 0.25</span>
          </div>
        </div>
        <div class="chartWrap" id="chart"></div>
      </section>
    </section>

    <section class="panel" style="margin-top:16px">
      <div class="panelHeader">
        <div>
          <h2>Mapa de calor variable-periodo</h2>
          <div class="panelHint">Haz clic en una fila para cambiar la variable del gráfico superior.</div>
        </div>
        <div class="filters">
          <button class="filterBtn active" data-filter="all">Todas</button>
          <button class="filterBtn" data-filter="alert">Alertas</button>
          <button class="filterBtn" data-filter="watch">Revisar</button>
          <button class="filterBtn" data-filter="stable">Estables</button>
        </div>
      </div>
      <div class="control" style="margin-bottom:12px">
        <label for="searchInput">Buscar variable</label>
        <input id="searchInput" placeholder="Ej. fecha, score, producto..." />
      </div>
      <div class="heatmap" id="heatmap"></div>
    </section>

    <section class="twoCols">
      <section class="panel">
        <div class="panelHeader">
          <div>
            <h2>Variables prioritarias</h2>
            <div class="panelHint">Ranking por mayor PSI histórico y estado actual.</div>
          </div>
        </div>
        <div class="ranking" id="ranking"></div>
      </section>

      <section class="panel">
        <div class="panelHeader">
          <div>
            <h2>Periodos con mayor deriva</h2>
            <div class="panelHint">Cortes donde se concentraron los cambios más fuertes.</div>
          </div>
        </div>
        <div class="periodCards" id="periods"></div>
      </section>
    </section>
  </main>

  <script>
    const REPORT = ${payload};
    const state = { column: "", filter: "all", search: "" };
    const WATCH = 0.10;
    const ALERT = 0.25;
    const clean = (value) => value === null || value === undefined ? "" : String(value);
    const html = (value) => clean(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
    const attr = html;
    const rows = (value) => Array.isArray(value) ? value.filter((row) => row && typeof row === "object") : [];
    const numeric = (value) => {
      if (typeof value === "number" && Number.isFinite(value)) return value;
      if (typeof value === "string" && value.trim()) {
        const parsed = Number(value);
        if (Number.isFinite(parsed)) return parsed;
      }
      return null;
    };
    const psi = (value) => Math.max(0, numeric(value) ?? 0);
    const fmt = (value) => {
      const number = numeric(value);
      if (number === null) return "0.0000";
      if (Math.abs(number) >= 10) return number.toFixed(2);
      if (Math.abs(number) >= 1) return number.toFixed(3);
      return number.toFixed(4);
    };
    const periodLabel = (value) => clean(value) || "Sin periodo";
    const risk = (value) => {
      const number = numeric(value) ?? 0;
      if (number >= ALERT) return "alert";
      if (number >= WATCH) return "watch";
      return "stable";
    };
    const riskLabel = (value) => {
      const kind = typeof value === "string" ? value : risk(value);
      return kind === "alert" ? "Alerta" : kind === "watch" ? "Revisar" : "Estable";
    };
    const riskTone = (value) => risk(value);
    const summary = REPORT && typeof REPORT.summary === "object" ? REPORT.summary : {};
    const columnRows = rows(REPORT.columns).filter((row) => Object.prototype.hasOwnProperty.call(row, "psi"));
    function buildTrends() {
      const grouped = new Map();
      const trendRows = rows(REPORT.period_trend);
      const actual = periodLabel(summary.actual_period);
      const expected = periodLabel(summary.expected_period || summary.reference_period);
      if (trendRows.length) {
        trendRows.forEach((periodRow) => {
          const period = periodLabel(periodRow.period || periodRow.actual_period);
          const reference = periodLabel(periodRow.expected_period || periodRow.reference_period);
          rows(periodRow.columns).forEach((columnRow) => {
            const column = clean(columnRow.column);
            if (!column) return;
            const points = grouped.get(column) || [];
            points.push({ period, reference, value: psi(columnRow.psi) });
            grouped.set(column, points);
          });
        });
      } else {
        columnRows.forEach((row) => {
          const column = clean(row.column);
          if (!column) return;
          grouped.set(column, [{ period: actual, reference: expected, value: psi(row.psi) }]);
        });
      }
      return Array.from(grouped.entries()).map(([column, points]) => {
        const latest = points[points.length - 1] || { period: actual, value: 0 };
        const peak = points.reduce((best, point) => point.value > best.value ? point : best, points[0] || latest);
        const average = points.reduce((total, point) => total + point.value, 0) / Math.max(1, points.length);
        return { column, points, latest: latest.value, latestPeriod: latest.period, peak: peak.value, peakPeriod: peak.period, average };
      }).sort((left, right) => right.peak - left.peak || right.latest - left.latest || left.column.localeCompare(right.column));
    }
    const trends = buildTrends();
    state.column = trends[0] ? trends[0].column : "";
    const maxPsi = numeric(summary.max_psi) ?? (trends[0] ? trends[0].peak : 0);
    const meanPsi = numeric(summary.mean_psi) ?? (trends.length ? trends.reduce((total, item) => total + item.latest, 0) / trends.length : 0);
    const alertColumns = numeric(summary.alert_columns) ?? trends.filter((item) => risk(item.latest) === "alert").length;
    const warningColumns = numeric(summary.warning_columns) ?? trends.filter((item) => risk(item.latest) === "watch").length;
    const stableColumns = Math.max(0, trends.length - alertColumns - warningColumns);
    const worstColumn = clean(summary.worst_column) || (trends[0] ? trends[0].column : "N/A");
    function currentTrend() {
      return trends.find((item) => item.column === state.column) || trends[0] || null;
    }
    function filteredTrends() {
      const search = state.search.trim().toLowerCase();
      return trends.filter((trend) => {
        const matchesFilter = state.filter === "all" || risk(trend.latest) === state.filter;
        const matchesSearch = !search || trend.column.toLowerCase().includes(search);
        return matchesFilter && matchesSearch;
      });
    }
    function kpi(label, value, hint, tone) {
      return '<div class="card tone' + tone + '"><div class="label">' + html(label) + '</div><div class="value">' + html(value) + '</div><div class="hint">' + html(hint) + '</div></div>';
    }
    function renderKpis() {
      document.getElementById("kpis").innerHTML =
        kpi("Variables", trends.length.toLocaleString("es-CO"), "Columnas evaluadas", "Brand") +
        kpi("En alerta", alertColumns.toLocaleString("es-CO"), "PSI >= 0.25", alertColumns ? "Alert" : "Stable") +
        kpi("Por revisar", warningColumns.toLocaleString("es-CO"), "0.10 <= PSI < 0.25", warningColumns ? "Watch" : "Stable") +
        kpi("PSI promedio", fmt(meanPsi), periodLabel(summary.expected_period || summary.reference_period) + " → " + periodLabel(summary.actual_period), risk(meanPsi) === "alert" ? "Alert" : risk(meanPsi) === "watch" ? "Watch" : "Stable");
      document.getElementById("verdictText").textContent = risk(maxPsi) === "alert"
        ? "Deriva fuerte detectada: " + worstColumn + " supera el umbral de alerta. Revisa cambios de población, definición o fuente antes de usar este resultado."
        : risk(maxPsi) === "watch"
          ? "Deriva moderada: " + worstColumn + " requiere seguimiento antes de tomar decisiones."
          : "La distribución está estable frente a los umbrales principales de PSI.";
    }
    function renderSelector() {
      const select = document.getElementById("columnSelect");
      select.innerHTML = trends.map((trend) => '<option value="' + attr(trend.column) + '">' + html(trend.column) + '</option>').join("");
      select.value = state.column;
      select.onchange = (event) => { state.column = event.target.value; render(); };
    }
    function renderFocus() {
      const trend = currentTrend();
      if (!trend) return;
      const previous = trend.points.length > 1 ? trend.points[trend.points.length - 2].value : null;
      const delta = previous === null ? null : trend.latest - previous;
      document.getElementById("focusRisk").innerHTML = '<span class="pill ' + riskTone(trend.latest) + '">' + riskLabel(trend.latest) + '</span>';
      document.getElementById("focusLatest").textContent = fmt(trend.latest);
      document.getElementById("focusPeak").textContent = fmt(trend.peak);
      document.getElementById("focusPeakPeriod").textContent = trend.peakPeriod;
      document.getElementById("focusDelta").textContent = delta === null ? "N/A" : (delta >= 0 ? "+" : "") + fmt(delta);
      document.getElementById("chartHint").textContent = "Tendencia PSI de " + trend.column + " contra el periodo anterior.";
    }
    function renderChart() {
      const trend = currentTrend();
      const target = document.getElementById("chart");
      if (!trend || !trend.points.length) {
        target.innerHTML = '<div class="empty">No hay tendencia disponible para esta variable.</div>';
        return;
      }
      const points = trend.points;
      const width = Math.max(900, points.length * 150 + 160);
      const height = 320;
      const pad = { left: 76, right: 42, top: 36, bottom: 70 };
      const max = Math.max(.3, trend.peak) * 1.1;
      const xFor = (index) => pad.left + (points.length === 1 ? (width - pad.left - pad.right) / 2 : (index / Math.max(1, points.length - 1)) * (width - pad.left - pad.right));
      const yFor = (value) => pad.top + (1 - Math.min(1, value / max)) * (height - pad.top - pad.bottom);
      const path = points.map((point, index) => (index ? "L " : "M ") + xFor(index).toFixed(1) + " " + yFor(point.value).toFixed(1)).join(" ");
      const thresholdLines = [WATCH, ALERT].filter((value) => value < max).map((threshold) => {
        const y = yFor(threshold);
        const color = threshold >= ALERT ? "#df4960" : "#d89318";
        return '<line x1="' + pad.left + '" x2="' + (width - pad.right) + '" y1="' + y + '" y2="' + y + '" stroke="' + color + '" stroke-dasharray="5 8" opacity=".35"/>';
      }).join("");
      const ticks = [0, max].map((tick) => {
        const y = yFor(tick);
        return '<line x1="' + pad.left + '" x2="' + (width - pad.right) + '" y1="' + y + '" y2="' + y + '" stroke="#d9e3f1" stroke-dasharray="' + (tick === 0 ? "0" : "5 8") + '"/><text x="' + (pad.left - 12) + '" y="' + (y + 4) + '" text-anchor="end" fill="#718096" font-size="11" font-weight="850">' + html(fmt(tick)) + '</text>';
      }).join("");
      target.innerHTML = '<svg viewBox="0 0 ' + width + ' ' + height + '" width="' + width + '" height="' + height + '" role="img" aria-label="Tendencia PSI">' +
        '<rect x="0" y="0" width="' + width + '" height="' + height + '" rx="18" fill="#f8fbff"/>' +
        thresholdLines + ticks +
        '<path d="' + path + '" fill="none" stroke="#2563eb" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>' +
        points.map((point, index) => {
          const x = xFor(index), y = yFor(point.value), tone = riskTone(point.value);
          const fill = tone === "alert" ? "#df4960" : tone === "watch" ? "#d89318" : "#21a76a";
          const labelX = index === 0 ? x + 28 : index === points.length - 1 ? x - 10 : x;
          const anchor = index === 0 ? "start" : index === points.length - 1 ? "end" : "middle";
          return '<line x1="' + x + '" x2="' + x + '" y1="' + pad.top + '" y2="' + (height - pad.bottom) + '" stroke="#d9e3f1" stroke-dasharray="2 10"/>' +
            '<circle cx="' + x + '" cy="' + y + '" r="8" fill="' + fill + '" stroke="#fff" stroke-width="3"/>' +
            '<text x="' + labelX + '" y="' + Math.max(18, y - 14) + '" text-anchor="' + anchor + '" fill="#172033" font-size="12" font-weight="950">' + html(fmt(point.value)) + '</text>' +
            '<text x="' + x + '" y="' + (height - pad.bottom + 26) + '" text-anchor="middle" fill="#526070" font-size="12" font-weight="850">' + html(point.period) + '</text>' +
            '<text x="' + x + '" y="' + (height - pad.bottom + 44) + '" text-anchor="middle" fill="#718096" font-size="10" font-weight="750">vs ' + html(point.reference) + '</text>';
        }).join("") +
        '</svg>';
    }
    function renderHeatmap() {
      const target = document.getElementById("heatmap");
      const visible = filteredTrends();
      const periods = Array.from(new Set(trends.flatMap((trend) => trend.points.map((point) => point.period))));
      if (!visible.length || !periods.length) {
        target.innerHTML = '<div class="empty">No hay variables para los filtros seleccionados.</div>';
        return;
      }
      target.innerHTML = '<table><thead><tr><th>Variable</th>' + periods.map((period) => '<th>' + html(period) + '</th>').join("") + '</tr></thead><tbody>' +
        visible.map((trend) => '<tr><td><button class="rowButton ' + (trend.column === state.column ? "active" : "") + '" data-column="' + attr(trend.column) + '">' + html(trend.column) + '</button><div class="hint">pico ' + html(fmt(trend.peak)) + " · " + html(riskLabel(trend.latest)) + '</div></td>' +
          periods.map((period) => {
            const point = trend.points.find((item) => item.period === period);
            return '<td>' + (point ? '<div class="cell ' + riskTone(point.value) + '">' + html(fmt(point.value)) + '</div>' : '<div class="cell" style="background:#eef3f9;color:#718096">-</div>') + '</td>';
          }).join("") + '</tr>').join("") + '</tbody></table>';
      target.querySelectorAll("[data-column]").forEach((button) => {
        button.addEventListener("click", () => { state.column = button.getAttribute("data-column") || state.column; render(); });
      });
    }
    function sparkline(points) {
      const width = 120, height = 38, max = Math.max(.3, ...points.map((point) => point.value));
      const xFor = (index) => points.length === 1 ? width / 2 : 5 + (index / Math.max(1, points.length - 1)) * (width - 10);
      const yFor = (value) => 5 + (1 - Math.min(1, value / max)) * (height - 10);
      const path = points.map((point, index) => (index ? "L " : "M ") + xFor(index).toFixed(1) + " " + yFor(point.value).toFixed(1)).join(" ");
      return '<svg class="spark" viewBox="0 0 ' + width + ' ' + height + '"><path d="' + path + '" fill="none" stroke="#2563eb" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>' +
        points.map((point, index) => '<circle cx="' + xFor(index) + '" cy="' + yFor(point.value) + '" r="3.5" fill="' + (riskTone(point.value) === "alert" ? "#df4960" : riskTone(point.value) === "watch" ? "#d89318" : "#21a76a") + '" stroke="#fff" stroke-width="1.5"/>').join("") + '</svg>';
    }
    function renderRanking() {
      const target = document.getElementById("ranking");
      const visible = filteredTrends().slice(0, 12);
      target.innerHTML = visible.length ? visible.map((trend) => '<button class="rankItem" data-column="' + attr(trend.column) + '"><div><div class="rankName">' + html(trend.column) + '</div><div class="hint">actual ' + html(fmt(trend.latest)) + " · pico " + html(fmt(trend.peak)) + " · " + html(riskLabel(trend.latest)) + '</div></div><div>' + sparkline(trend.points) + '</div></button>').join("") : '<div class="empty">No hay variables para mostrar.</div>';
      target.querySelectorAll("[data-column]").forEach((button) => {
        button.addEventListener("click", () => { state.column = button.getAttribute("data-column") || state.column; render(); window.scrollTo({ top: 0, behavior: "smooth" }); });
      });
    }
    function renderPeriods() {
      const trendRows = rows(REPORT.period_trend).slice().sort((a, b) => psi(b.max_psi) - psi(a.max_psi)).slice(0, 7);
      const target = document.getElementById("periods");
      if (!trendRows.length) {
        target.innerHTML = '<div class="empty">No hay suficientes periodos para resumir deriva temporal.</div>';
        return;
      }
      target.innerHTML = trendRows.map((row) => {
        const value = psi(row.max_psi);
        const tone = riskTone(value);
        const width = Math.max(3, Math.min(100, (value / Math.max(maxPsi, .25)) * 100));
        return '<div class="periodCard"><div style="display:flex;align-items:flex-start;justify-content:space-between;gap:10px"><div><strong>' + html(periodLabel(row.period)) + '</strong><div class="hint">contra ' + html(periodLabel(row.expected_period)) + '</div></div><span class="pill ' + tone + '">' + html(fmt(value)) + '</span></div><div class="bar" style="margin-top:12px"><i style="width:' + width + '%;background:' + (tone === "alert" ? "var(--red)" : tone === "watch" ? "var(--amber)" : "var(--green)") + '"></i></div><div class="hint">Mayor movimiento: <strong>' + html(row.worst_column || "N/A") + '</strong> · ' + html(clean(row.alert_columns || 0)) + ' alertas</div></div>';
      }).join("");
    }
    function render() {
      renderKpis();
      renderSelector();
      renderFocus();
      renderChart();
      renderHeatmap();
      renderRanking();
      renderPeriods();
    }
    document.querySelectorAll("[data-filter]").forEach((button) => {
      button.addEventListener("click", () => {
        state.filter = button.getAttribute("data-filter") || "all";
        document.querySelectorAll("[data-filter]").forEach((item) => item.classList.toggle("active", item === button));
        render();
      });
    });
    document.getElementById("searchInput").addEventListener("input", (event) => {
      state.search = event.target.value || "";
      render();
    });
    render();
  </script>
</body>
</html>`;
}

function downloadPsiHtmlReport(report: Record<string, unknown>) {
  downloadHtmlDocument(buildPsiHtmlReport(report), "dagflow-psi");
}

type EtlInsightReportKind = "quality" | "missing" | "duplicates";

function buildEtlInsightHtmlReport(report: Record<string, unknown>, kind: EtlInsightReportKind) {
  const generatedAt = new Date().toLocaleString("es-CO", {
    timeZone: APP_TIME_ZONE,
    dateStyle: "medium",
    timeStyle: "short",
  });
  const summary = isPlainRecord(report.summary) ? report.summary : {};
  const qualityTrendRows = kind === "quality" ? reportArrayRows(report.quality_trend) : [];
  const psiReport = kind === "quality" && isPlainRecord(report.psi) ? report.psi : null;
  const psiSummary = psiReport && isPlainRecord(psiReport.summary) ? psiReport.summary : {};
  const psiNotApplicable = previewCellValue(psiSummary.mode) === "not_applicable_without_analysis_date";
  const hasApplicablePsi = Boolean(psiReport && !psiNotApplicable);
  const maxPsi = numericMetric(psiSummary.max_psi);
  const profileRows = kind === "quality" ? reportArrayRows(report.profile_columns) : reportArrayRows(report.columns);
  const rowCount = reportInteger(summary.rows);
  const columnRows = profileRows.map((row) => {
    const missing = reportInteger(row.missing);
    const missingPct = numericMetric(row.missing_pct) ?? (rowCount ? missing / rowCount : 0);
    const unique = reportInteger(row.n_unique);
    return {
      column: previewCellValue(row.column) || "columna",
      dtype: previewCellValue(row.dtype) || "",
      missing,
      missingPct,
      unique,
      uniqueRatio: rowCount ? Math.min(1, unique / rowCount) : 0,
    };
  }).sort((left, right) => right.missing - left.missing || left.column.localeCompare(right.column));
  const totalColumns = reportInteger(summary.columns) || columnRows.length;
  const missingCells = kind === "quality"
    ? reportInteger(summary.missing_cells)
    : columnRows.reduce((total, row) => total + row.missing, 0);
  const columnsWithMissing = kind === "quality"
    ? columnRows.filter((row) => row.missing > 0).length
    : reportInteger(summary.columns_with_missing) || columnRows.filter((row) => row.missing > 0).length;
  const duplicateRows = reportInteger(summary.duplicate_rows);
  const duplicateRatio = rowCount ? duplicateRows / rowCount : 0;
  const totalCells = rowCount * Math.max(1, totalColumns);
  const missingRatio = totalCells ? missingCells / totalCells : 0;
  const worstMissing = columnRows[0] ?? null;
  const subset = Array.isArray(summary.subset)
    ? summary.subset.map((item) => previewCellValue(item)).filter(Boolean)
    : [];
  const titleByKind = {
    quality: "Reporte de calidad de datos",
    missing: "Reporte de valores faltantes",
    duplicates: "Reporte de duplicados",
  };
  const eyebrowByKind = {
    quality: "Dagflow · Data Quality",
    missing: "Dagflow · Missing Values",
    duplicates: "Dagflow · Duplicate Analysis",
  };
  const subtitleByKind = {
    quality: "Perfil ejecutivo para revisar faltantes, duplicados, cardinalidad y columnas que requieren atención antes de continuar el flujo.",
    missing: "Lectura enfocada en la concentración de nulos por variable, con filtros para priorizar limpieza e imputación.",
    duplicates: "Diagnóstico del volumen de duplicados y del criterio usado para identificarlos.",
  };
  const filenameByKind = {
    quality: "dagflow-data-quality",
    missing: "dagflow-missing-values",
    duplicates: "dagflow-duplicate-analysis",
  };
  const verdictTone = kind === "duplicates"
    ? duplicateRows === 0 ? "stable" : duplicateRatio >= 0.05 ? "alert" : "watch"
    : missingCells === 0 && duplicateRows === 0 ? "stable" : missingRatio >= 0.05 || duplicateRatio >= 0.05 ? "alert" : "watch";
  const verdictTitle = kind === "duplicates"
    ? duplicateRows === 0 ? "Sin duplicados detectados" : duplicateRatio >= 0.05 ? "Duplicados relevantes detectados" : "Duplicados bajos, revisar criterio"
    : verdictTone === "stable" ? "Dataset sin alertas visibles" : verdictTone === "alert" ? "Calidad con puntos críticos" : "Calidad con puntos de revisión";
  const verdictBody = kind === "duplicates"
    ? duplicateRows === 0
      ? "El criterio actual no encontró duplicados. Puedes continuar, salvo que necesites una llave de negocio más estricta."
      : "Revisa si los duplicados son esperados. Si no lo son, ajusta la llave o agrega Drop Duplicates antes de continuar."
    : verdictTone === "stable"
      ? "No se detectaron celdas faltantes ni filas duplicadas en este reporte."
      : "Prioriza las columnas con mayor concentración de faltantes y valida los duplicados antes de usar este dataset en nodos posteriores.";
  const model = {
    kind,
    title: titleByKind[kind],
    eyebrow: eyebrowByKind[kind],
    subtitle: subtitleByKind[kind],
    generatedAt,
    verdictTone,
    verdictTitle,
    verdictBody,
    rowCount,
    totalColumns,
    missingCells,
    missingRatio,
    columnsWithMissing,
    duplicateRows,
    duplicateRatio,
    worstMissing,
    subset,
    rows: columnRows,
    qualityTrendRows,
    hasApplicablePsi,
    psiNotApplicable,
    showColumns: kind !== "quality" || !psiReport,
    metrics: (kind === "duplicates"
      ? [
        { label: "Filas", value: rowCount.toLocaleString("es-CO"), hint: "Total analizado", tone: "brand" },
        { label: "Duplicadas", value: duplicateRows.toLocaleString("es-CO"), hint: `${reportPercent(duplicateRatio)} de filas`, tone: duplicateRows ? verdictTone : "stable" },
        { label: "Llave usada", value: subset.length ? String(subset.length) : "Fila completa", hint: subset.length ? subset.join(", ") : "Sin subset personalizado", tone: "neutral" },
      ]
      : [
        { label: "Filas", value: rowCount.toLocaleString("es-CO"), hint: `${totalColumns.toLocaleString("es-CO")} columnas analizadas`, tone: "brand" },
        { label: "Faltantes", value: missingCells.toLocaleString("es-CO"), hint: `${reportPercent(missingRatio)} de celdas`, tone: missingCells ? "watch" : "stable" },
        { label: "Columnas con nulos", value: `${columnsWithMissing}/${totalColumns || columnRows.length}`, hint: worstMissing ? `Mayor: ${worstMissing.column}` : "Sin columnas críticas", tone: columnsWithMissing ? "watch" : "stable" },
        { label: "Duplicados", value: duplicateRows.toLocaleString("es-CO"), hint: `${reportPercent(duplicateRatio)} de filas`, tone: duplicateRows ? "alert" : "stable" },
      ]).concat(kind === "quality" && hasApplicablePsi ? [
        {
          label: "PSI máximo",
          value: psiMetricValue(maxPsi),
          hint: previewCellValue(psiSummary.worst_column) || "Variable más inestable",
          tone: psiRisk(maxPsi) === "alert" ? "alert" : psiRisk(maxPsi) === "watch" ? "watch" : "stable",
        },
        {
          label: "Variables alerta PSI",
          value: reportInteger(psiSummary.alert_columns).toLocaleString("es-CO"),
          hint: "PSI >= 0.25",
          tone: reportInteger(psiSummary.alert_columns) ? "alert" : "stable",
        },
      ] : []),
  };
  const payload = jsonForInlineScript(model);
  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${model.title}</title>
  <style>
    :root {
      color-scheme: light;
      --bg: #f6f8fb;
      --panel: #ffffff;
      --soft: #f8fafc;
      --ink: #172033;
      --muted: #718096;
      --line: #d9e3f1;
      --brand: #a8662d;
      --brand-soft: #fff6ed;
      --green: #1fa96d;
      --green-soft: #ecfdf4;
      --amber: #d5921c;
      --amber-soft: #fff7df;
      --red: #dc4960;
      --red-soft: #fff0f2;
      --blue: #2563eb;
      --shadow: 0 24px 80px rgba(18, 31, 54, .12);
      font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      color: var(--ink);
      background:
        radial-gradient(circle at 10% 0%, rgba(168, 102, 45, .15), transparent 340px),
        radial-gradient(circle at 88% 8%, rgba(37, 99, 235, .10), transparent 320px),
        var(--bg);
    }
    button, input { font: inherit; }
    button { cursor: pointer; }
    .page { width: min(1380px, calc(100% - 40px)); margin: 28px auto 52px; }
    .hero, .panel, .card {
      border: 1px solid var(--line);
      background: rgba(255,255,255,.92);
      box-shadow: var(--shadow);
    }
    .hero { border-radius: 28px; padding: 26px; }
    .heroTop { display: flex; align-items: flex-start; justify-content: space-between; gap: 20px; }
    .eyebrow { color: var(--brand); font-size: 12px; font-weight: 950; letter-spacing: .18em; text-transform: uppercase; }
    h1 { margin: 8px 0 0; font-size: clamp(30px, 4vw, 52px); line-height: 1; letter-spacing: -.035em; }
    .subtitle { margin: 12px 0 0; max-width: 820px; color: var(--muted); font-size: 15px; line-height: 1.58; }
    .stamp { min-width: 220px; border: 1px solid var(--line); border-radius: 18px; background: rgba(255,255,255,.78); padding: 14px; color: var(--muted); font-size: 12px; }
    .stamp strong { display: block; margin-top: 4px; color: var(--ink); font-size: 15px; }
    .verdict { margin-top: 20px; display: grid; grid-template-columns: 44px 1fr auto; gap: 14px; align-items: center; border: 1px solid; border-radius: 20px; padding: 15px; }
    .verdictIcon { display: grid; place-items: center; width: 44px; height: 44px; border-radius: 14px; background: rgba(255,255,255,.66); font-weight: 950; }
    .verdict.stable { border-color: rgba(31,169,109,.42); background: var(--green-soft); }
    .verdict.watch { border-color: rgba(213,146,28,.42); background: var(--amber-soft); }
    .verdict.alert { border-color: rgba(220,73,96,.42); background: var(--red-soft); }
    .kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin-top: 18px; }
    .card { border-radius: 18px; box-shadow: 0 14px 44px rgba(18, 31, 54, .07); padding: 16px; }
    .card.stable { border-color: rgba(31,169,109,.38); background: linear-gradient(180deg, #fff, var(--green-soft)); }
    .card.watch { border-color: rgba(213,146,28,.38); background: linear-gradient(180deg, #fff, var(--amber-soft)); }
    .card.alert { border-color: rgba(220,73,96,.38); background: linear-gradient(180deg, #fff, var(--red-soft)); }
    .card.brand { border-color: rgba(168,102,45,.35); background: linear-gradient(180deg, #fff, var(--brand-soft)); }
    .label { color: var(--muted); font-size: 11px; font-weight: 950; letter-spacing: .14em; text-transform: uppercase; }
    .value { margin-top: 8px; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 30px; font-weight: 950; letter-spacing: -.03em; }
    .hint { margin-top: 6px; color: var(--muted); font-size: 12px; line-height: 1.45; }
    .panel { margin-top: 16px; border-radius: 22px; box-shadow: 0 16px 52px rgba(18,31,54,.08); overflow: hidden; }
    .panelHeader { display: flex; align-items: flex-start; justify-content: space-between; gap: 14px; padding: 18px 18px 0; }
    h2 { margin: 0; font-size: 18px; letter-spacing: -.01em; }
    .panelHint { margin-top: 4px; color: var(--muted); font-size: 13px; }
    .trendIntro { margin: 14px 18px 0; color: var(--muted); font-size: 13px; line-height: 1.55; }
    .chartGrid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin: 16px 18px 0; }
    .chartPanel { border: 1px solid var(--line); border-radius: 18px; background: linear-gradient(180deg, #fff, #f8fafc); padding: 14px; }
    .chartTitle { display: flex; align-items: center; justify-content: space-between; gap: 10px; color: var(--ink); font-size: 13px; font-weight: 950; }
    .chartValue { color: var(--muted); font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 12px; font-weight: 900; }
    .chartWrap { margin-top: 10px; width: 100%; overflow: hidden; border-radius: 14px; background: #f4f7fb; }
    .chartSvg { display: block; width: 100%; height: 220px; }
    .axis { stroke: #d9e3f1; stroke-width: 1; }
    .grid { stroke: #e5edf7; stroke-width: 1; stroke-dasharray: 4 7; }
    .line { fill: none; stroke: var(--brand); stroke-width: 4; stroke-linecap: round; stroke-linejoin: round; }
    .lineFill { fill: rgba(168, 102, 45, .12); }
    .point { fill: var(--panel); stroke: var(--brand); stroke-width: 3; }
    .chartLabel { fill: var(--muted); font: 600 11px Inter, ui-sans-serif, system-ui, sans-serif; }
    .note { margin: 16px 18px 0; border: 1px solid rgba(213,146,28,.38); border-radius: 16px; background: var(--amber-soft); padding: 12px 14px; color: #744d08; font-size: 13px; line-height: 1.5; }
    .tools { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .search { min-width: 260px; border: 1px solid var(--line); border-radius: 14px; background: var(--soft); padding: 10px 12px; outline: 0; }
    .filterBtn { border: 1px solid var(--line); border-radius: 999px; background: var(--panel); color: var(--muted); padding: 8px 11px; font-size: 12px; font-weight: 900; }
    .filterBtn.active { border-color: var(--brand); background: var(--brand); color: white; }
    .tableWrap { margin: 16px 18px 18px; max-height: 540px; overflow: auto; border: 1px solid var(--line); border-radius: 18px; background: var(--panel); }
    table { width: 100%; border-collapse: separate; border-spacing: 0; }
    th { position: sticky; top: 0; z-index: 1; background: #f4f7fb; color: var(--muted); font-size: 11px; font-weight: 950; letter-spacing: .12em; text-transform: uppercase; }
    th, td { border-bottom: 1px solid var(--line); padding: 11px 12px; text-align: left; }
    tr:last-child td { border-bottom: 0; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; }
    .barCell { min-width: 220px; }
    .bar { height: 10px; border-radius: 999px; background: #e9eef6; overflow: hidden; }
    .bar i { display: block; height: 100%; border-radius: inherit; }
    .barRow { display: grid; grid-template-columns: minmax(120px, 1fr) 74px; align-items: center; gap: 10px; }
    .pill { display: inline-flex; border: 1px solid var(--line); border-radius: 999px; background: var(--soft); padding: 7px 10px; font-size: 12px; font-weight: 900; }
    .duplicateGrid { display: grid; grid-template-columns: 300px 1fr; gap: 16px; padding: 18px; }
    .donut { position: relative; width: 220px; height: 220px; margin: 0 auto; border-radius: 999px; background: conic-gradient(var(--red) var(--duplicate-angle), #e9eef6 0); display: grid; place-items: center; }
    .donut:after { content: ""; position: absolute; inset: 24px; border-radius: inherit; background: var(--panel); }
    .donutText { position: relative; z-index: 1; text-align: center; }
    .donutText strong { display: block; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 34px; }
    .empty { margin: 18px; border: 1px dashed var(--line); border-radius: 16px; padding: 28px; color: var(--muted); text-align: center; }
    @media (max-width: 900px) {
      .heroTop, .verdict, .duplicateGrid { grid-template-columns: 1fr; display: grid; }
      .kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .chartGrid { grid-template-columns: 1fr; }
      .stamp { min-width: 0; }
    }
    @media (max-width: 640px) {
      .page { width: min(100% - 20px, 1380px); margin-top: 12px; }
      .hero { padding: 16px; border-radius: 20px; }
      .kpis { grid-template-columns: 1fr; }
      .tools { width: 100%; }
      .search { min-width: 100%; }
    }
    @media print {
      body { background: white; }
      .page { width: auto; margin: 0; }
      .hero, .panel, .card { box-shadow: none; }
      .tools, .stamp button { display: none; }
      .tableWrap { max-height: none; overflow: visible; }
    }
  </style>
</head>
<body>
  <main class="page">
    <section class="hero">
      <div class="heroTop">
        <div>
          <div class="eyebrow" id="eyebrow"></div>
          <h1 id="title"></h1>
          <p class="subtitle" id="subtitle"></p>
        </div>
        <div class="stamp">
          Generado
          <strong id="generatedAt"></strong>
          <div style="margin-top:10px">Exportado desde Dagflow Local</div>
          <button class="filterBtn active" style="margin-top:12px" type="button" onclick="window.print()">Imprimir / PDF</button>
        </div>
      </div>
      <div id="verdict" class="verdict"></div>
      <div class="kpis" id="kpis"></div>
    </section>

    <section class="panel" id="trendPanel" hidden>
      <div class="panelHeader">
        <div>
          <h2>Resumen por fecha de análisis</h2>
          <div class="panelHint" id="trendHint"></div>
        </div>
      </div>
      <p class="trendIntro" id="trendIntro"></p>
      <div class="chartGrid" id="trendCharts"></div>
      <div class="tableWrap"><table id="trendTable"></table></div>
    </section>

    <section class="panel" id="columnsPanel">
      <div class="panelHeader">
        <div>
          <h2 id="columnsTitle">Columnas analizadas</h2>
          <div class="panelHint" id="columnsHint"></div>
        </div>
        <div class="tools">
          <input id="search" class="search" placeholder="Buscar columna..." />
          <button class="filterBtn active" data-filter="all">Todas</button>
          <button class="filterBtn" data-filter="missing">Con faltantes</button>
          <button class="filterBtn" data-filter="high">Críticas</button>
          <button class="filterBtn" data-filter="clean">Limpias</button>
        </div>
      </div>
      <div class="tableWrap"><table id="columnsTable"></table></div>
    </section>

    <section class="panel" id="duplicatePanel" hidden>
      <div class="duplicateGrid">
        <div>
          <div class="donut" id="donut"><div class="donutText"><strong id="duplicatePct"></strong><span class="label">duplicado</span></div></div>
        </div>
        <div>
          <h2>Criterio de duplicado</h2>
          <p class="panelHint" id="duplicateHint"></p>
          <div style="margin-top:16px;display:flex;flex-wrap:wrap;gap:8px" id="subset"></div>
          <div class="kpis" style="grid-template-columns:repeat(2,minmax(0,1fr));margin-top:18px" id="duplicateKpis"></div>
        </div>
      </div>
    </section>
  </main>
  <script>
    const MODEL = ${payload};
    const state = { filter: "all", search: "" };
    const html = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
    const fmt = (value) => Number(value || 0).toLocaleString("es-CO");
    const pct = (value) => (Number(value || 0) * 100).toFixed(2) + "%";
    const toneLabel = (tone) => tone === "alert" ? "!" : tone === "watch" ? "!" : "✓";
    const barColor = (value) => value >= .2 ? "var(--red)" : value > 0 ? "var(--amber)" : "var(--green)";
    const num = (value) => {
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : null;
    };
    const periodLabel = (row) => String(row.period ?? row.analysis_date ?? row.fecha ?? row.date ?? row.group ?? "Base completa");
    const metricText = (value, format) => {
      const parsed = num(value) ?? 0;
      if (format === "percent") return pct(parsed);
      if (format === "psi") return parsed.toFixed(3);
      return fmt(parsed);
    };
    function trendMetricRows(metric) {
      return (MODEL.qualityTrendRows || [])
        .map((row) => ({ row, value: num(row[metric]) }))
        .filter((item) => item.value !== null);
    }
    function trendChart(metric, title, format, tone) {
      const items = trendMetricRows(metric);
      if (items.length < 2) return "";
      const values = items.map((item) => item.value);
      const minValue = Math.min(...values, 0);
      const maxValue = Math.max(...values, minValue + 1);
      const span = maxValue - minValue || 1;
      const width = 720;
      const height = 240;
      const left = 48;
      const right = 24;
      const top = 24;
      const bottom = 44;
      const innerWidth = width - left - right;
      const innerHeight = height - top - bottom;
      const color = tone === "alert" ? "var(--red)" : tone === "watch" ? "var(--amber)" : tone === "stable" ? "var(--green)" : "var(--brand)";
      const fillColor = tone === "alert"
        ? "rgba(220, 73, 96, .13)"
        : tone === "watch"
          ? "rgba(213, 146, 28, .13)"
          : tone === "stable"
            ? "rgba(31, 169, 109, .13)"
            : "rgba(168, 102, 45, .13)";
      const points = items.map((item, index) => {
        const x = left + (items.length === 1 ? innerWidth / 2 : (index / (items.length - 1)) * innerWidth);
        const y = top + innerHeight - (((item.value || 0) - minValue) / span) * innerHeight;
        return { x, y, item };
      });
      const path = points.map((point, index) => (index === 0 ? "M" : "L") + point.x.toFixed(1) + " " + point.y.toFixed(1)).join(" ");
      const area = path + " L " + points[points.length - 1].x.toFixed(1) + " " + (top + innerHeight) + " L " + points[0].x.toFixed(1) + " " + (top + innerHeight) + " Z";
      const last = items[items.length - 1];
      const xLabels = points.map((point, index) => {
        if (index !== 0 && index !== points.length - 1 && index % Math.ceil(points.length / 4) !== 0) return "";
        return '<text class="chartLabel" x="' + point.x.toFixed(1) + '" y="' + (height - 15) + '" text-anchor="middle">' + html(periodLabel(point.item.row)).slice(0, 14) + '</text>';
      }).join("");
      return '<div class="chartPanel"><div class="chartTitle"><span>' + html(title) + '</span><span class="chartValue">' + html(metricText(last.value, format)) + '</span></div><div class="chartWrap"><svg class="chartSvg" viewBox="0 0 ' + width + ' ' + height + '" role="img" aria-label="' + html(title) + '">' +
        '<line class="axis" x1="' + left + '" y1="' + (top + innerHeight) + '" x2="' + (width - right) + '" y2="' + (top + innerHeight) + '"></line>' +
        '<line class="grid" x1="' + left + '" y1="' + top + '" x2="' + (width - right) + '" y2="' + top + '"></line>' +
        '<line class="grid" x1="' + left + '" y1="' + (top + innerHeight / 2) + '" x2="' + (width - right) + '" y2="' + (top + innerHeight / 2) + '"></line>' +
        '<path class="lineFill" d="' + area + '" style="fill:' + fillColor + '"></path>' +
        '<path class="line" d="' + path + '" style="stroke:' + color + '"></path>' +
        points.map((point) => '<circle class="point" cx="' + point.x.toFixed(1) + '" cy="' + point.y.toFixed(1) + '" r="5" style="stroke:' + color + '"><title>' + html(periodLabel(point.item.row)) + ': ' + html(metricText(point.item.value, format)) + '</title></circle>').join("") +
        '<text class="chartLabel" x="' + (left - 10) + '" y="' + (top + 5) + '" text-anchor="end">' + html(metricText(maxValue, format)) + '</text>' +
        '<text class="chartLabel" x="' + (left - 10) + '" y="' + (top + innerHeight) + '" text-anchor="end">' + html(metricText(minValue, format)) + '</text>' +
        xLabels +
        '</svg></div></div>';
    }
    function renderTrends() {
      const rows = MODEL.qualityTrendRows || [];
      if (MODEL.kind !== "quality" || !rows.length) return;
      document.getElementById("trendPanel").hidden = false;
      const byPeriod = rows.length > 1;
      document.getElementById("trendHint").textContent = byPeriod
        ? "Cada fila representa una fecha o periodo de análisis calculado desde el dataset."
        : "No se eligió fecha de análisis; Dagflow calculó las métricas sobre toda la base.";
      document.getElementById("trendIntro").textContent = MODEL.psiNotApplicable
        ? "PSI se omitió porque no hay fecha de análisis. Las demás métricas se calcularon sobre el dataset completo."
        : "Usa este resumen para detectar crecimiento de volumen, concentración de faltantes, duplicados y deriva PSI en el tiempo.";
      const hasPsi = rows.some((row) => num(row.psi_max) !== null);
      const charts = byPeriod
        ? [
          trendChart("rows", "Volumen de filas", "number", "brand"),
          trendChart("missing_pct", "Tasa de faltantes", "percent", "watch"),
          trendChart("duplicate_pct", "Tasa de duplicados", "percent", "alert"),
          hasPsi ? trendChart("psi_max", "PSI máximo", "psi", "brand") : "",
        ].filter(Boolean).join("")
        : "";
      document.getElementById("trendCharts").innerHTML = charts;
      document.getElementById("trendCharts").hidden = !charts;
      const showPsi = rows.some((row) => num(row.psi_max) !== null || row.psi_worst_column);
      document.getElementById("trendTable").innerHTML =
        '<thead><tr><th>Fecha</th><th>Filas</th><th>Faltantes</th><th>% faltantes</th><th>Duplicados</th><th>% duplicados</th>' +
        (showPsi ? '<th>PSI máximo</th><th>Mayor PSI</th>' : '') +
        '</tr></thead><tbody>' +
        rows.map((row) => '<tr><td class="mono"><strong>' + html(periodLabel(row)) + '</strong></td><td class="mono">' + fmt(row.rows) + '</td><td class="mono">' + fmt(row.missing_cells) + '</td><td class="mono">' + pct(row.missing_pct) + '</td><td class="mono">' + fmt(row.duplicate_rows) + '</td><td class="mono">' + pct(row.duplicate_pct) + '</td>' +
          (showPsi ? '<td class="mono">' + (num(row.psi_max) === null ? "N/A" : metricText(row.psi_max, "psi")) + '</td><td class="mono">' + html(row.psi_worst_column || "N/A") + '</td>' : '') +
          '</tr>').join("") +
        '</tbody>';
      if (MODEL.psiNotApplicable && !document.getElementById("psiNote")) {
        const note = document.createElement("div");
        note.id = "psiNote";
        note.className = "note";
        note.textContent = "PSI requiere comparar periodos. Selecciona una fecha de análisis para habilitar deriva y tendencias PSI.";
        document.getElementById("trendPanel").insertBefore(note, document.getElementById("trendCharts"));
      }
    }
    function renderHero() {
      document.getElementById("eyebrow").textContent = MODEL.eyebrow;
      document.getElementById("title").textContent = MODEL.title;
      document.getElementById("subtitle").textContent = MODEL.subtitle;
      document.getElementById("generatedAt").textContent = MODEL.generatedAt;
      document.getElementById("verdict").className = "verdict " + MODEL.verdictTone;
      document.getElementById("verdict").innerHTML = '<div class="verdictIcon">' + toneLabel(MODEL.verdictTone) + '</div><div><strong>' + html(MODEL.verdictTitle) + '</strong><div class="hint">' + html(MODEL.verdictBody) + '</div></div><span class="pill">' + html(MODEL.kind) + '</span>';
      document.getElementById("kpis").innerHTML = MODEL.metrics.map((metric) => '<div class="card ' + html(metric.tone || "neutral") + '"><div class="label">' + html(metric.label) + '</div><div class="value">' + html(metric.value) + '</div><div class="hint">' + html(metric.hint || "") + '</div></div>').join("");
    }
    function visibleRows() {
      const search = state.search.trim().toLowerCase();
      return MODEL.rows.filter((row) => {
        const matchesSearch = !search || row.column.toLowerCase().includes(search) || row.dtype.toLowerCase().includes(search);
        const matchesFilter =
          state.filter === "all" ||
          (state.filter === "missing" && row.missing > 0) ||
          (state.filter === "high" && row.missingPct >= .2) ||
          (state.filter === "clean" && row.missing === 0);
        return matchesSearch && matchesFilter;
      });
    }
    function renderRows() {
      if (!MODEL.showColumns) {
        document.getElementById("columnsPanel").hidden = true;
        return;
      }
      const table = document.getElementById("columnsTable");
      const rows = visibleRows();
      document.getElementById("columnsHint").textContent = MODEL.kind === "missing"
        ? "Ordenado por concentración de nulos para priorizar limpieza."
        : "Faltantes y cardinalidad por variable para decidir ajustes antes de continuar.";
      if (!rows.length) {
        table.innerHTML = '<tbody><tr><td><div class="empty">No hay columnas para los filtros activos.</div></td></tr></tbody>';
        return;
      }
      table.innerHTML = '<thead><tr><th>#</th><th>Columna</th><th>Tipo</th><th>Faltantes</th><th>% faltante</th><th>Únicos</th></tr></thead><tbody>' +
        rows.map((row, index) => '<tr><td class="mono">' + (index + 1) + '</td><td class="mono"><strong>' + html(row.column) + '</strong></td><td><span class="pill">' + html(row.dtype || "N/A") + '</span></td><td class="mono">' + fmt(row.missing) + '</td><td class="barCell"><div class="barRow"><div class="bar"><i style="width:' + Math.max(2, Math.min(100, row.missingPct * 100)) + '%;background:' + barColor(row.missingPct) + '"></i></div><span class="mono">' + pct(row.missingPct) + '</span></div></td><td class="mono">' + (row.unique ? fmt(row.unique) : "N/A") + '</td></tr>').join("") +
        '</tbody>';
    }
    function renderDuplicates() {
      if (MODEL.kind !== "duplicates") return;
      document.getElementById("columnsPanel").hidden = true;
      document.getElementById("duplicatePanel").hidden = false;
      document.getElementById("duplicatePct").textContent = pct(MODEL.duplicateRatio);
      document.getElementById("donut").style.setProperty("--duplicate-angle", Math.max(1, Math.min(100, MODEL.duplicateRatio * 100)) + "%");
      document.getElementById("duplicateHint").textContent = MODEL.duplicateRows
        ? "Si estos duplicados no son esperados, ajusta la llave o ejecuta Drop Duplicates antes de publicar el resultado."
        : "No se detectaron duplicados con el criterio actual.";
      document.getElementById("subset").innerHTML = MODEL.subset.length
        ? MODEL.subset.map((item) => '<span class="pill mono">' + html(item) + '</span>').join("")
        : '<span class="pill">Toda la fila</span>';
      document.getElementById("duplicateKpis").innerHTML =
        '<div class="card brand"><div class="label">Filas</div><div class="value">' + fmt(MODEL.rowCount) + '</div><div class="hint">Total analizado</div></div>' +
        '<div class="card ' + (MODEL.duplicateRows ? MODEL.verdictTone : "stable") + '"><div class="label">Duplicadas</div><div class="value">' + fmt(MODEL.duplicateRows) + '</div><div class="hint">' + pct(MODEL.duplicateRatio) + ' de filas</div></div>';
    }
    document.querySelectorAll("[data-filter]").forEach((button) => {
      button.addEventListener("click", () => {
        state.filter = button.getAttribute("data-filter") || "all";
        document.querySelectorAll("[data-filter]").forEach((item) => item.classList.toggle("active", item === button));
        renderRows();
      });
    });
    document.getElementById("search").addEventListener("input", (event) => {
      state.search = event.target.value || "";
      renderRows();
    });
    renderHero();
    renderTrends();
    renderRows();
    renderDuplicates();
  </script>
</body>
</html>`;
}

function downloadEtlInsightHtmlReport(report: Record<string, unknown>, kind: EtlInsightReportKind) {
  const filenameByKind = {
    quality: "dagflow-data-quality",
    missing: "dagflow-missing-values",
    duplicates: "dagflow-duplicate-analysis",
  };
  downloadHtmlDocument(buildEtlInsightHtmlReport(report, kind), filenameByKind[kind]);
}

function backtestingPeriodLabel(row: Record<string, unknown>) {
  return backtestingPeriodValue(row) || "Sin periodo";
}

function BacktestingTrendChart({
  rows,
  metricKey,
  onMetricKeyChange,
  scopeLabel,
  activePeriodKey,
}: {
  rows: Record<string, unknown>[];
  metricKey: string;
  onMetricKeyChange: (metric: string) => void;
  scopeLabel: string;
  activePeriodKey?: string;
}) {
  const tr = useTr();
  const chartRows = useMemo(() => {
    return [...rows]
      .filter((row) => numericMetric(row[metricKey]) !== null)
      .sort((left, right) =>
        backtestingPeriodLabel(left).localeCompare(backtestingPeriodLabel(right), undefined, {
          numeric: true,
          sensitivity: "base",
        }),
      );
  }, [metricKey, rows]);
  const values = chartRows.map((row) => numericMetric(row[metricKey]) ?? 0);
  const latest = values.at(-1);
  const previous = values.length > 1 ? values.at(-2) : null;
  const delta = latest != null && previous != null ? latest - previous : null;
  const average = values.length ? values.reduce((total, value) => total + value, 0) / values.length : null;
  const observedMinimum = values.length ? Math.min(...values) : null;
  const observedMaximum = values.length ? Math.max(...values) : null;
  const width = Math.max(980, chartRows.length * 92 + 96);
  const height = 270;
  const padding = { left: 64, right: 30, top: 34, bottom: 78 };
  const minValue = values.length ? Math.min(...values, 0) : 0;
  const maxValue = values.length ? Math.max(...values, 1) : 1;
  const span = Math.max(0.0001, maxValue - minValue);
  const yTicks = Array.from({ length: 5 }, (_, index) => maxValue - (index / 4) * span);
  const points = chartRows.map((row, index) => {
    const x = chartRows.length === 1
      ? padding.left + (width - padding.left - padding.right) / 2
      : padding.left + (index / (chartRows.length - 1)) * (width - padding.left - padding.right);
    const number = numericMetric(row[metricKey]) ?? 0;
    const y = padding.top + (1 - (number - minValue) / span) * (height - padding.top - padding.bottom);
    return { x, y, row, number };
  });
  const linePath = points.map((point, index) => `${index === 0 ? "M" : "L"} ${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(" ");
  const areaPath = points.length > 1
    ? `${linePath} L ${points.at(-1)!.x.toFixed(1)} ${height - padding.bottom} L ${points[0].x.toFixed(1)} ${height - padding.bottom} Z`
    : "";
  const lastLabel = chartRows.at(-1) ? backtestingPeriodLabel(chartRows.at(-1)!) : "";
  const availableMetrics = BACKTESTING_TREND_METRICS.filter((metric) =>
    rows.some((row) => numericMetric(row[metric]) !== null),
  );

  return (
    <div className="rounded-xl border border-line bg-bg-panel p-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <div className="text-sm font-semibold text-ink-primary"><T es={"Tendencia por período"} en={"Trend by period"} /></div>
          <div className="mt-0.5 text-xs text-ink-muted">
            <T es={"Evolución de"} en={"Evolution of"} /> <span className="font-semibold text-ink-secondary">{BACKTESTING_METRIC_LABELS[metricKey] ?? metricKey}</span>{" "}
            <T es={"para"} en={"for"} /> {scopeLabel.toLowerCase()}.
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {availableMetrics.map((metric) => (
            <button
              key={metric}
              type="button"
              className={
                "rounded-lg border px-2.5 py-1.5 text-[11px] font-bold transition-colors " +
                (metricKey === metric
                  ? "border-brand-500 bg-brand-500 text-white shadow-sm"
                  : "border-line bg-bg-input text-ink-secondary hover:border-brand-300 hover:text-ink-primary")
              }
              onClick={() => onMetricKeyChange(metric)}
            >
              {BACKTESTING_METRIC_LABELS[metric] ?? metric}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-4 space-y-3">
        <div className="rounded-xl border border-line bg-bg-hover/20 p-3">
          {points.length === 0 ? (
            <div className="flex h-56 items-center justify-center rounded-lg border border-dashed border-line text-center text-sm text-ink-muted">
              <T es={"No hay períodos con la métrica seleccionada."} en={"There are no periods with the selected metric."} />
            </div>
          ) : (
            <div className="overflow-x-auto pb-1">
              <svg
                viewBox={`0 0 ${width} ${height}`}
                preserveAspectRatio="xMinYMin meet"
                className="h-72 min-w-full max-w-none overflow-visible"
                style={{ width }}
                aria-label={tr(`Tendencia de ${BACKTESTING_METRIC_LABELS[metricKey] ?? metricKey} por período`, `${BACKTESTING_METRIC_LABELS[metricKey] ?? metricKey} trend by period`)}
                data-period-count={chartRows.length}
                data-series-color="brand-copper"
              >
              <defs>
                <linearGradient id="backtesting-trend-fill" x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0%" stopColor="rgb(168 102 45)" stopOpacity="0.22" />
                  <stop offset="100%" stopColor="rgb(168 102 45)" stopOpacity="0.02" />
                </linearGradient>
              </defs>
              {yTicks.map((value) => {
                const y = padding.top + (1 - (value - minValue) / span) * (height - padding.top - padding.bottom);
                return (
                  <g key={value}>
                    <line
                      x1={padding.left}
                      x2={width - padding.right}
                      y1={y}
                      y2={y}
                      stroke="currentColor"
                      className="text-line"
                      strokeDasharray="4 8"
                    />
                    <text
                      x={padding.left - 12}
                      y={y + 4}
                      textAnchor="end"
                      fill="currentColor"
                      className="text-[10px] font-semibold text-ink-muted"
                    >
                      {metricValue(metricKey, value)}
                    </text>
                  </g>
                );
              })}
              <line
                x1={padding.left}
                x2={padding.left}
                y1={padding.top}
                y2={height - padding.bottom}
                stroke="currentColor"
                className="text-line"
              />
              <line
                x1={padding.left}
                x2={width - padding.right}
                y1={height - padding.bottom}
                y2={height - padding.bottom}
                stroke="currentColor"
                className="text-line"
              />
              {activePeriodKey && points
                .filter((point) => backtestingPeriodKey(point.row) === activePeriodKey)
                .map((point) => (
                  <rect
                    key={`selected-${backtestingPeriodKey(point.row)}`}
                    x={Math.max(padding.left, point.x - 34)}
                    y={padding.top}
                    width={Math.min(68, width - padding.right - Math.max(padding.left, point.x - 34))}
                    height={height - padding.top - padding.bottom}
                    rx="8"
                    fill="rgb(168 102 45)"
                    opacity="0.08"
                  />
                ))}
              {areaPath && <path d={areaPath} fill="url(#backtesting-trend-fill)" />}
              <path d={linePath} fill="none" stroke="rgb(168 102 45)" strokeLinecap="round" strokeLinejoin="round" strokeWidth="4" />
              {points.map((point, index) => {
                const active = Boolean(activePeriodKey && backtestingPeriodKey(point.row) === activePeriodKey);
                return (
                <g
                  key={`${backtestingPeriodLabel(point.row)}-${index}`}
                  data-backtesting-period={backtestingPeriodKey(point.row)}
                  data-selected={active ? "true" : "false"}
                >
                  <line
                    x1={point.x}
                    x2={point.x}
                    y1={padding.top}
                    y2={height - padding.bottom}
                    stroke="currentColor"
                    className="text-line opacity-70"
                    strokeDasharray="2 10"
                  />
                  <circle
                    cx={point.x}
                    cy={point.y}
                    r={active ? 7 : 5}
                    fill={active ? "rgb(124 69 29)" : "rgb(168 102 45)"}
                    stroke="white"
                    strokeWidth="2"
                  />
                  <text
                    x={point.x}
                    y={Math.max(14, point.y - 11)}
                    textAnchor="middle"
                    fill="currentColor"
                    className="text-[10px] font-bold text-ink-secondary"
                  >
                    {metricValue(metricKey, point.number)}
                  </text>
                  <text
                    x={point.x}
                    y={height - padding.bottom + 25}
                    transform={`rotate(-35 ${point.x} ${height - padding.bottom + 25})`}
                    textAnchor="end"
                    fill="currentColor"
                    className="text-[10px] font-semibold text-ink-muted"
                  >
                    {backtestingPeriodLabel(point.row)}
                  </text>
                  <title>
                    {backtestingPeriodLabel(point.row)} · {metricValue(metricKey, point.number)}
                  </title>
                </g>
                );
              })}
              <text x={padding.left} y={padding.top - 14} fill="currentColor" className="text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                <T es="Valor" en="Value" />
              </text>
              <text x={width - padding.right} y={height - 8} textAnchor="end" fill="currentColor" className="text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                <T es={"Período"} en={"Period"} />
              </text>
            </svg>
            </div>
          )}
        </div>
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-xl border border-line bg-bg-hover/20 p-3">
            <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted"><T es={"Último período"} en={"Last period"} /></div>
            <div className="mt-1 font-mono text-xl font-bold text-ink-primary">{latest == null ? "NULL" : metricValue(metricKey, latest)}</div>
            <div className="mt-1 truncate text-xs text-ink-muted">{lastLabel || tr("Sin datos", "No data")}</div>
          </div>
          <div className="rounded-xl border border-line bg-bg-hover/20 p-3">
            <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted"><T es={"Cambio reciente"} en={"Recent change"} /></div>
            <div className={
              "mt-1 font-mono text-xl font-bold " +
              (delta == null ? "text-ink-primary" : delta >= 0 ? "text-emerald-600 dark:text-emerald-300" : "text-rose-600 dark:text-rose-300")
            }>
              {delta == null ? "NULL" : `${delta >= 0 ? "+" : ""}${metricValue(metricKey, delta)}`}
            </div>
            <div className="mt-1 text-xs text-ink-muted"><T es={"Contra el período anterior."} en={"Against the previous period."} /></div>
          </div>
          <div className="rounded-xl border border-line bg-bg-hover/20 p-3">
            <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted"><T es={"Promedio histórico"} en={"Historical average"} /></div>
            <div className="mt-1 font-mono text-xl font-bold text-ink-primary">
              {average == null ? "NULL" : metricValue(metricKey, average)}
            </div>
            <div className="mt-1 text-xs text-ink-muted"><T es={"Sobre"} en={"About"} /> {values.length.toLocaleString()} <T es={"períodos."} en={"periods."} /></div>
          </div>
          <div className="rounded-xl border border-line bg-bg-hover/20 p-3">
            <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted"><T es={"Rango observado"} en={"Observed range"} /></div>
            <div className="mt-1 font-mono text-base font-bold text-ink-primary">
              {observedMinimum == null || observedMaximum == null
                ? "NULL"
                : `${metricValue(metricKey, observedMinimum)} – ${metricValue(metricKey, observedMaximum)}`}
            </div>
            <div className="mt-1 text-xs text-ink-muted"><T es={"Mínimo y máximo del histórico."} en={"Minimum and maximum of the history."} /></div>
          </div>
        </div>
      </div>
    </div>
  );
}

function BacktestingPopulationCharts({
  rows,
  scopeLabel,
  activePeriodKey,
}: {
  rows: Record<string, unknown>[];
  scopeLabel: string;
  activePeriodKey?: string;
}) {
  const tr = useTr();
  const chartRows = useMemo(
    () => sortBacktestingPeriodRows(rows).filter((row) => numericMetric(row.rows) !== null),
    [rows],
  );
  if (!chartRows.length) return null;

  const volumes = chartRows.map((row) => Math.max(0, numericMetric(row.rows) ?? 0));
  const maxVolume = Math.max(...volumes, 1);
  const minVolume = Math.min(...volumes);
  const totalVolume = volumes.reduce((total, value) => total + value, 0);
  const averageVolume = totalVolume / volumes.length;
  const peakIndex = volumes.indexOf(maxVolume);
  const volumeSpread = maxVolume - minVolume;
  const volumeDomainPadding = volumeSpread > 0
    ? Math.max(volumeSpread * 0.16, maxVolume * 0.008)
    : Math.max(maxVolume * 0.04, 1);
  const volumeDomainMin = Math.max(0, minVolume - volumeDomainPadding);
  const volumeDomainMax = Math.max(volumeDomainMin + 1, maxVolume + volumeDomainPadding);
  const volumeDomainSpan = volumeDomainMax - volumeDomainMin;
  const width = Math.max(980, chartRows.length * 92 + 112);
  const height = 260;
  const padding = { left: 74, right: 28, top: 38, bottom: 72 };
  const plotHeight = height - padding.top - padding.bottom;
  const plotWidth = width - padding.left - padding.right;
  const volumePoints = chartRows.map((row, index) => {
    const value = volumes[index];
    const x = chartRows.length === 1
      ? padding.left + plotWidth / 2
      : padding.left + (index / (chartRows.length - 1)) * plotWidth;
    const y = padding.top + (1 - (value - volumeDomainMin) / volumeDomainSpan) * plotHeight;
    return {
      row,
      value,
      x,
      y,
      key: backtestingPeriodKey(row),
      label: backtestingPeriodLabel(row),
    };
  });
  const volumeLinePath = volumePoints
    .map((point, index) => `${index === 0 ? "M" : "L"} ${point.x.toFixed(1)} ${point.y.toFixed(1)}`)
    .join(" ");
  const compositionRows = chartRows.filter((row) =>
    numericMetric(row.positive_rate) !== null || numericMetric(row.negative_rate) !== null,
  );
  const compositionPoints = compositionRows.map((row) => {
    const positiveRaw = numericMetric(row.positive_rate);
    const negativeRaw = numericMetric(row.negative_rate);
    let positive = Math.min(1, Math.max(0, positiveRaw ?? (negativeRaw == null ? 0 : 1 - negativeRaw)));
    let negative = Math.min(1, Math.max(0, negativeRaw ?? 1 - positive));
    const total = positive + negative;
    if (total > 0 && Math.abs(total - 1) > 0.0001) {
      positive /= total;
      negative /= total;
    }
    return {
      row,
      key: backtestingPeriodKey(row),
      label: backtestingPeriodLabel(row),
      positive,
      negative,
    };
  });
  const compositionWidth = Math.max(940, compositionPoints.length * 96 + 112);
  const compositionHeight = 300;
  const compositionPadding = { left: 60, right: 26, top: 54, bottom: 58 };
  const compositionPlotHeight = compositionHeight - compositionPadding.top - compositionPadding.bottom;
  const compositionPlotWidth = compositionWidth - compositionPadding.left - compositionPadding.right;
  const compositionSlotWidth = compositionPlotWidth / Math.max(1, compositionPoints.length);
  const compositionBarWidth = Math.min(54, compositionSlotWidth * 0.58);
  const averagePositive = compositionPoints.length
    ? compositionPoints.reduce((total, point) => total + point.positive, 0) / compositionPoints.length
    : 0;
  const minimumPositive = compositionPoints.length ? Math.min(...compositionPoints.map((point) => point.positive)) : 0;
  const maximumPositive = compositionPoints.length ? Math.max(...compositionPoints.map((point) => point.positive)) : 0;
  const requestedCompositionIndex = compositionPoints.findIndex(
    (point) => Boolean(activePeriodKey && point.key === activePeriodKey),
  );
  const fallbackCompositionIndex = Math.max(0, compositionPoints.length - 1);
  const effectiveCompositionIndex = requestedCompositionIndex >= 0
    ? requestedCompositionIndex
    : fallbackCompositionIndex;
  const focusedComposition = compositionPoints[effectiveCompositionIndex];
  const previousComposition = effectiveCompositionIndex > 0 ? compositionPoints[effectiveCompositionIndex - 1] : null;
  const focusedPositiveDelta = focusedComposition && previousComposition
    ? (focusedComposition.positive - previousComposition.positive) * 100
    : null;
  const compositionTrendPath = compositionPoints.map((point, index) => {
    const x = compositionPadding.left + index * compositionSlotWidth + compositionSlotWidth / 2;
    const y = compositionPadding.top + (1 - point.positive) * compositionPlotHeight;
    return `${index === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`;
  }).join(" ");

  return (
    <section className="space-y-3">
      <div>
        <div className="text-sm font-semibold text-ink-primary"><T es={"Población y estabilidad"} en={"Population and stability"} /></div>
        <div className="mt-0.5 text-xs text-ink-muted">
          <T es={"Volumen y mezcla de clases por período para"} en={"Volume and mix of classes per term for"} /> {scopeLabel.toLowerCase()}.
        </div>
      </div>
      <div className="space-y-4">
        <div className="rounded-xl border border-line bg-bg-panel p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="text-sm font-semibold text-ink-primary"><T es={"Registros por período"} en={"Records by period"} /></div>
              <div className="mt-0.5 text-xs text-ink-muted"><T es={"Detecta cambios de cobertura y caídas de población."} en={"Detects coverage changes and population drops."} /></div>
            </div>
            <div className="flex flex-wrap gap-2 text-[10px] font-bold uppercase tracking-wider text-ink-muted">
              <span className="rounded-lg border border-line bg-bg-hover/20 px-2 py-1"><T es="Total" en="Total" /> {metricValue("rows", totalVolume)}</span>
              <span className="rounded-lg border border-line bg-bg-hover/20 px-2 py-1"><T es={"Promedio"} en={"Average"} /> {metricValue("rows", averageVolume)}</span>
            </div>
          </div>
          <div className="mt-3 overflow-x-auto pb-1">
            <svg
              viewBox={`0 0 ${width} ${height}`}
              preserveAspectRatio="xMinYMin meet"
              className="h-64 min-w-full max-w-none"
              style={{ width }}
              aria-label={tr("Registros por período", "Records by period")}
              data-period-count={chartRows.length}
              data-chart-type="line"
            >
              {[0, 0.5, 1].map((ratio) => {
                const value = volumeDomainMax - ratio * volumeDomainSpan;
                const y = padding.top + ratio * plotHeight;
                return (
                  <g key={ratio}>
                    <line x1={padding.left} x2={width - padding.right} y1={y} y2={y} stroke="currentColor" className="text-line" strokeDasharray="4 8" />
                    <text x={padding.left - 10} y={y + 4} textAnchor="end" fill="currentColor" className="text-[10px] font-semibold text-ink-muted">
                      {metricValue("rows", value)}
                    </text>
                  </g>
                );
              })}
              {volumePoints.map((point, index) => {
                const active = Boolean(activePeriodKey && point.key === activePeriodKey);
                return (
                  <g
                    key={`${point.key}-${index}`}
                    data-backtesting-period={point.key}
                    data-selected={active ? "true" : "false"}
                  >
                    {active && (
                      <rect
                        x={Math.max(padding.left, point.x - 32)}
                        y={padding.top - 16}
                        width={64}
                        height={plotHeight + 34}
                        rx="8"
                        fill="rgb(180 83 9)"
                        opacity="0.08"
                      />
                    )}
                    <line
                      x1={point.x}
                      x2={point.x}
                      y1={padding.top}
                      y2={height - padding.bottom}
                      stroke="currentColor"
                      className="text-line"
                      strokeDasharray="2 10"
                    />
                    <text x={point.x} y={Math.max(16, point.y - 11)} textAnchor="middle" fill="currentColor" className="text-[9px] font-bold text-ink-secondary">
                      {metricValue("rows", point.value)}
                    </text>
                    <text x={point.x} y={height - padding.bottom + 24} transform={`rotate(-35 ${point.x} ${height - padding.bottom + 24})`} textAnchor="end" fill="currentColor" className={`text-[10px] font-semibold ${active ? "text-brand-700 dark:text-brand-300" : "text-ink-muted"}`}>
                      {point.label}
                    </text>
                    <title>{tr(`${point.label} · ${metricValue("rows", point.value)} registros`, `${point.label} ${metricValue("rows", point.value)} records`)}</title>
                  </g>
                );
              })}
              <path
                d={volumeLinePath}
                fill="none"
                stroke="rgb(14 165 233)"
                strokeWidth="3"
                strokeLinecap="round"
                strokeLinejoin="round"
                pointerEvents="none"
              />
              {volumePoints.map((point, index) => {
                const active = Boolean(activePeriodKey && point.key === activePeriodKey);
                return (
                  <circle
                    key={`volume-point-${point.key}-${index}`}
                    cx={point.x}
                    cy={point.y}
                    r={active ? 6 : 4.5}
                    fill={active ? "rgb(180 83 9)" : "rgb(14 165 233)"}
                    stroke="white"
                    strokeWidth="2"
                    pointerEvents="none"
                  />
                );
              })}
            </svg>
          </div>
          <div className="mt-2 text-xs text-ink-muted">
            <T es="Pico:" en="Peak:" /> <span className="font-semibold text-ink-secondary">{backtestingPeriodLabel(chartRows[peakIndex])}</span> <T es={"con"} en={"with"} /> {metricValue("rows", maxVolume)} <T es={"registros."} en={"records."} />
          </div>
        </div>

        {compositionPoints.length > 0 && focusedComposition && (
          <div className="overflow-hidden rounded-xl border border-line bg-bg-panel" data-backtesting-composition-chart>
            <div className="flex flex-wrap items-start justify-between gap-3 px-4 pb-3 pt-4">
              <div>
                <div className="text-sm font-semibold text-ink-primary"><T es={"Composición del target"} en={"Target composition"} /></div>
                <div className="mt-0.5 text-xs text-ink-muted">
                  <T es={"Evolución porcentual de clases; cambios persistentes pueden anticipar drift o sesgo de población."} en={"Percentage evolution of classes; Persistent changes may anticipate drift or population bias."} />
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[11px] font-semibold text-ink-muted">
                <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-brand-500" /> <T es={"Positivos"} en={"Positives"} /></span>
                <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-slate-400" /> <T es={"Negativos"} en={"Negatives"} /></span>
                <span className="rounded-md border border-line bg-bg-hover/20 px-2 py-1 font-mono">
                  <T es={"Promedio positivo"} en={"Positive average"} /> {(averagePositive * 100).toFixed(1)}%
                </span>
              </div>
            </div>

            <div className="overflow-x-auto border-y border-line bg-bg-hover/10 px-2 pb-1 pt-2">
              <svg
                viewBox={`0 0 ${compositionWidth} ${compositionHeight}`}
                preserveAspectRatio="xMinYMin meet"
                className="h-[300px] min-w-full max-w-none"
                style={{ width: compositionWidth }}
                role="img"
                aria-label={tr("Composición del target por período", "Target composition by period")}
                data-period-count={compositionPoints.length}
                data-series-color="brand-copper"
              >
                {[0, 0.5, 1].map((ratio) => {
                  const y = compositionPadding.top + ratio * compositionPlotHeight;
                  const label = Math.round((1 - ratio) * 100);
                  return (
                    <g key={ratio}>
                      <line
                        x1={compositionPadding.left}
                        x2={compositionWidth - compositionPadding.right}
                        y1={y}
                        y2={y}
                        stroke="currentColor"
                        className="text-line"
                        strokeDasharray={ratio === 0.5 ? "4 7" : undefined}
                      />
                      <text x={compositionPadding.left - 10} y={y + 4} textAnchor="end" fill="currentColor" className="text-[10px] font-semibold text-ink-muted">
                        {label}%
                      </text>
                    </g>
                  );
                })}
                {compositionPoints.map((point, index) => {
                  const x = compositionPadding.left + index * compositionSlotWidth + (compositionSlotWidth - compositionBarWidth) / 2;
                  const positiveHeight = point.positive * compositionPlotHeight;
                  const negativeHeight = point.negative * compositionPlotHeight;
                  const positiveY = compositionPadding.top + compositionPlotHeight - positiveHeight;
                  const active = Boolean(activePeriodKey && point.key === activePeriodKey);
                  const negativeLabelInside = negativeHeight >= 26;
                  const positiveLabelInside = positiveHeight >= 26;
                  const negativeLabelY = negativeLabelInside
                    ? compositionPadding.top + negativeHeight / 2 + 3
                    : compositionPadding.top - 10;
                  const positiveLabelY = positiveLabelInside
                    ? positiveY + positiveHeight / 2 + 3
                    : compositionPadding.top + compositionPlotHeight + 15;
                  return (
                    <g
                      key={`${point.key}-${index}`}
                      data-composition-period={point.key}
                      data-selected={active ? "true" : "false"}
                    >
                      {active && (
                        <rect
                          x={x - 12}
                          y={compositionPadding.top - 20}
                          width={compositionBarWidth + 24}
                          height={compositionPlotHeight + 46}
                          rx="9"
                          fill="rgb(168 102 45)"
                          opacity="0.08"
                        />
                      )}
                      <rect
                        x={x}
                        y={compositionPadding.top}
                        width={compositionBarWidth}
                        height={negativeHeight}
                        rx="5"
                        fill="rgb(148 163 184)"
                        opacity={active ? 1 : 0.82}
                      />
                      <rect
                        x={x}
                        y={positiveY}
                        width={compositionBarWidth}
                        height={positiveHeight}
                        rx="5"
                        fill={active ? "rgb(124 69 29)" : "rgb(168 102 45)"}
                      />
                      <text
                        x={x + compositionBarWidth / 2}
                        y={negativeLabelY}
                        textAnchor="middle"
                        fill={negativeLabelInside ? "white" : "currentColor"}
                        className={`text-[8.5px] font-bold ${negativeLabelInside ? "" : "text-ink-secondary"}`}
                        data-composition-class="negative"
                      >
                        N {(point.negative * 100).toFixed(1)}%
                      </text>
                      <text
                        x={x + compositionBarWidth / 2}
                        y={positiveLabelY}
                        textAnchor="middle"
                        fill={positiveLabelInside ? "white" : "currentColor"}
                        className={`text-[8.5px] font-bold ${positiveLabelInside ? "" : "text-brand-700 dark:text-brand-300"}`}
                        data-composition-class="positive"
                      >
                        P {(point.positive * 100).toFixed(1)}%
                      </text>
                      <text
                        x={x + compositionBarWidth / 2}
                        y={compositionHeight - 24}
                        textAnchor="middle"
                        fill="currentColor"
                        className={`text-[10px] font-semibold ${active ? "text-brand-700 dark:text-brand-300" : "text-ink-muted"}`}
                      >
                        {point.label}
                      </text>
                      <title>{`${point.label} · ${(point.positive * 100).toFixed(1)}% positivos · ${(point.negative * 100).toFixed(1)}% negativos`}</title>
                    </g>
                  );
                })}
                <path
                  d={compositionTrendPath}
                  fill="none"
                  stroke="rgb(168 102 45)"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  opacity="0.9"
                  pointerEvents="none"
                />
                {compositionPoints.map((point, index) => {
                  const x = compositionPadding.left + index * compositionSlotWidth + compositionSlotWidth / 2;
                  const y = compositionPadding.top + (1 - point.positive) * compositionPlotHeight;
                  const active = Boolean(activePeriodKey && point.key === activePeriodKey);
                  return (
                    <circle
                      key={`composition-point-${point.key}-${index}`}
                      cx={x}
                      cy={y}
                      r={active ? 5 : 3.5}
                      fill={active ? "rgb(124 69 29)" : "rgb(168 102 45)"}
                      stroke="white"
                      strokeWidth="2"
                      pointerEvents="none"
                    />
                  );
                })}
              </svg>
            </div>

            <div
              className="grid divide-y divide-line sm:grid-cols-2 sm:divide-x sm:divide-y-0 xl:grid-cols-4"
              data-backtesting-period={focusedComposition.key}
              data-selected={activePeriodKey && focusedComposition.key === activePeriodKey ? "true" : "false"}
            >
              <div className="px-4 py-3">
                <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted">{activePeriodKey ? tr("Período seleccionado", "Selected period") : tr("Último período", "Last period")}</div>
                <div className="mt-1 font-mono text-base font-bold text-ink-primary">{focusedComposition.label}</div>
              </div>
              <div className="px-4 py-3">
                <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted"><T es={"Composición observada"} en={"Observed composition"} /></div>
                <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 font-mono text-sm font-bold">
                  <span className="text-brand-700 dark:text-brand-300">{(focusedComposition.positive * 100).toFixed(1)}<T es={"% positivos"} en={"% positive"} /></span>
                  <span className="text-ink-secondary">{(focusedComposition.negative * 100).toFixed(1)}<T es={"% negativos"} en={"% negative"} /></span>
                </div>
              </div>
              <div className="px-4 py-3">
                <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted"><T es={"Cambio vs. anterior"} en={"Change vs. former"} /></div>
                <div className={`mt-1 font-mono text-base font-bold ${focusedPositiveDelta == null ? "text-ink-primary" : focusedPositiveDelta >= 0 ? "text-emerald-600 dark:text-emerald-300" : "text-rose-600 dark:text-rose-300"}`}>
                  {focusedPositiveDelta == null ? tr("Sin referencia", "No reference") : `${focusedPositiveDelta >= 0 ? "+" : ""}${focusedPositiveDelta.toFixed(1)} p.p.`}
                </div>
              </div>
              <div className="px-4 py-3">
                <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted"><T es={"Rango positivo"} en={"Positive range"} /></div>
                <div className="mt-1 font-mono text-base font-bold text-ink-primary">
                  {(minimumPositive * 100).toFixed(1)}% – {(maximumPositive * 100).toFixed(1)}%
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

function ModelBacktestingReportPreview({
  report: rawReport,
  sort,
  onSort,
  initialReportName,
}: {
  report: Record<string, unknown>;
  sort: PreviewSort;
  onSort: (next: PreviewSort) => void;
  initialReportName: string;
}) {
  const tr = useTr();
  const report = useMemo(() => normalizeBacktestingReportPeriodCollections(rawReport), [rawReport]);
  const defaultReportName = initialReportName.trim() || "Backtesting del modelo";
  const [reportName, setReportName] = useState(defaultReportName);
  useEffect(() => {
    setReportName(defaultReportName);
  }, [defaultReportName]);
  const segmentRows = useMemo(
    () => rowsFromList(report.metrics_by_segment).filter((row) => Object.prototype.hasOwnProperty.call(row, "group")),
    [report],
  );
  const periodRowsRaw = useMemo(
    () => normalizeBacktestingPeriodRows(report, report.metrics_by_period, { fallbackToGroup: true }),
    [report],
  );
  const periodSegmentRowsRaw = useMemo(
    () => normalizeBacktestingPeriodRows(report, report.metrics_by_period_segment),
    [report],
  );
  const segmentCascadeRows = useMemo(() => rowsFromList(report.metrics_by_segment_cascade), [report]);
  const periodSegmentCascadeRowsRaw = useMemo(
    () => normalizeBacktestingPeriodRows(report, report.metrics_by_period_segment_cascade),
    [report],
  );
  const segmentBreakdownRows = useMemo(() => rowsFromList(report.metrics_by_segment_breakdown), [report]);
  const periodSegmentBreakdownRowsRaw = useMemo(
    () => normalizeBacktestingPeriodRows(report, report.metrics_by_period_segment_breakdown),
    [report],
  );
  const segmentColumns = useMemo(
    () => backtestingSegmentColumns(report, [
      ...segmentRows,
      ...segmentCascadeRows,
      ...segmentBreakdownRows,
      ...periodSegmentRowsRaw,
      ...periodSegmentCascadeRowsRaw,
      ...periodSegmentBreakdownRowsRaw,
    ]),
    [periodSegmentBreakdownRowsRaw, periodSegmentCascadeRowsRaw, periodSegmentRowsRaw, report, segmentBreakdownRows, segmentCascadeRows, segmentRows],
  );
  const hasSegmentCascade = segmentCascadeRows.length > 0;
  const hasSegmentFacets = segmentBreakdownRows.length > 0;
  const primarySegmentRows = hasSegmentFacets ? segmentBreakdownRows : hasSegmentCascade ? segmentCascadeRows : segmentRows;
  const segmentOptions = useMemo(() => {
    const seen = new Set<string>();
    return primarySegmentRows.flatMap((row) => {
      const key = backtestingSegmentKey(row, segmentColumns);
      if (seen.has(key)) return [];
      seen.add(key);
      return [{
        key,
        label: backtestingSegmentLabel(row, segmentColumns),
        row,
        count: numericMetric(row.rows),
      }];
    });
  }, [primarySegmentRows, segmentColumns]);
  const [selectedSegment, setSelectedSegment] = useState("__all__");
  const [selectedSegmentFilters, setSelectedSegmentFilters] = useState<Record<string, string>>({});
  const [showOnlyCompatibleFilters, setShowOnlyCompatibleFilters] = useState(false);
  const hasSegmentBreakdown = hasSegmentFacets;
  const hasSegmentHierarchy = !hasSegmentCascade && !hasSegmentFacets && segmentColumns.length > 1 && segmentRows.some((row) =>
    segmentColumns.every((column) => Object.prototype.hasOwnProperty.call(row, column)),
  );
  const segmentCascadeGroups = useMemo(
    () =>
      segmentColumns.map((column, index) => {
        return {
          column,
          level: index + 1,
          // Faceted navigation must expose the complete catalog at every
          // level. Selection only changes emphasis and compatibility; it
          // must not make sibling or child values disappear.
          rows: backtestingCascadeRowsForLevel(segmentCascadeRows, index + 1, {}, segmentColumns),
        };
      }).filter((group) => group.rows.length > 0),
    [segmentCascadeRows, segmentColumns],
  );
  const segmentBreakdownGroups = useMemo(
    () =>
      segmentColumns.map((column) => ({
        column,
        rows: backtestingBreakdownRowsForColumn(segmentBreakdownRows, column),
      })).filter((group) => group.rows.length > 0),
    [segmentBreakdownRows, segmentColumns],
  );
  const segmentDimensionGroups = useMemo(
    () =>
      segmentColumns.map((column, index) => ({
        column,
        options: backtestingSegmentDimensionOptions(segmentRows, segmentColumns, index, {}),
      })),
    [segmentColumns, segmentRows],
  );
  const periodOptions = useMemo(() => {
    const seen = new Set<string>();
    return [...periodRowsRaw, ...periodSegmentRowsRaw, ...periodSegmentCascadeRowsRaw, ...periodSegmentBreakdownRowsRaw]
      .filter(backtestingHasPeriodValue)
      .flatMap((row) => {
        const key = backtestingPeriodKey(row);
        if (seen.has(key)) return [];
        seen.add(key);
        return [{ key, label: backtestingPeriodLabel(row) }];
      })
      .sort((left, right) =>
        left.label.localeCompare(right.label, undefined, {
          numeric: true,
          sensitivity: "base",
        }),
      );
  }, [periodRowsRaw, periodSegmentBreakdownRowsRaw, periodSegmentCascadeRowsRaw, periodSegmentRowsRaw]);
  const [selectedPeriod, setSelectedPeriod] = useState("__all__");
  const [segmentSearch, setSegmentSearch] = useState("");

  const resetSelectedSegment = useCallback(() => {
    setSelectedSegment("__all__");
    setSelectedSegmentFilters({});
    setSegmentSearch("");
  }, []);

  const selectSegmentDimension = useCallback(
    (column: string, columnIndex: number, valueKey: string) => {
      const preferredFilters = { ...selectedSegmentFilters, [column]: valueKey };
      const preferredRow = segmentRows.find((row) =>
        backtestingRowMatchesSegmentFilters(row, preferredFilters, segmentColumns),
      );
      const prefixFilters = Object.fromEntries(
          segmentColumns
            .slice(0, columnIndex)
            .flatMap((previousColumn) =>
              selectedSegmentFilters[previousColumn]
                ? [[previousColumn, selectedSegmentFilters[previousColumn]]]
                : [],
            ),
        ) as Record<string, string>;
      const prefixCandidate = { ...prefixFilters, [column]: valueKey };
      const prefixRow = segmentRows.find((row) =>
        backtestingRowMatchesSegmentFilters(row, prefixCandidate, segmentColumns),
      );
      const compatibleFilters = preferredRow
        ? preferredFilters
        : prefixRow
          ? prefixCandidate
          : { [column]: valueKey };
      const completedFilters = completeBacktestingSegmentFilters(
        segmentRows,
        segmentColumns,
        { ...compatibleFilters, [column]: valueKey },
      );
      const selectedRow = backtestingSegmentRowFromFilters(segmentRows, segmentColumns, completedFilters);
      setSelectedSegmentFilters(completedFilters);
      setSelectedSegment(selectedRow ? backtestingSegmentKey(selectedRow, segmentColumns) : "__all__");
      setSegmentSearch("");
    },
    [segmentColumns, segmentRows, selectedSegmentFilters],
  );

  const selectSegmentCascadeRow = useCallback(
    (row: Record<string, unknown>) => {
      setSelectedSegment(backtestingSegmentKey(row, segmentColumns));
      setSelectedSegmentFilters(backtestingSegmentFiltersFromCascadeRow(row, segmentColumns));
      setSegmentSearch("");
    },
    [segmentColumns],
  );

  const selectSegmentFacet = useCallback(
    (column: string, valueKey: string) => {
      const nextFilters = { ...selectedSegmentFilters };
      if (nextFilters[column] === valueKey) {
        delete nextFilters[column];
      } else {
        nextFilters[column] = valueKey;
      }
      const selectedRow = backtestingSegmentRowForIndependentFilters(
        segmentRows,
        segmentCascadeRows,
        segmentBreakdownRows,
        segmentColumns,
        nextFilters,
      );
      setSelectedSegmentFilters(nextFilters);
      setSelectedSegment(
        Object.keys(nextFilters).length
          ? selectedRow
            ? backtestingSegmentKey(selectedRow, segmentColumns)
            : "__unavailable__"
          : "__all__",
      );
      setSegmentSearch("");
    },
    [segmentBreakdownRows, segmentCascadeRows, segmentColumns, segmentRows, selectedSegmentFilters],
  );

  useEffect(() => {
    if (selectedSegment === "__all__") return;
    if (hasSegmentFacets) return;
    const selectedRow = primarySegmentRows.find((row) => backtestingSegmentKey(row, segmentColumns) === selectedSegment) ?? null;
    if (!selectedRow) {
      setSelectedSegment("__all__");
      setSelectedSegmentFilters({});
      return;
    }
    if (hasSegmentCascade) {
      setSelectedSegmentFilters(backtestingSegmentFiltersFromCascadeRow(selectedRow, segmentColumns));
    } else if (hasSegmentHierarchy) {
      setSelectedSegmentFilters(backtestingSegmentFiltersFromRow(selectedRow, segmentColumns));
    }
  }, [hasSegmentCascade, hasSegmentFacets, hasSegmentHierarchy, selectedSegment, segmentColumns, primarySegmentRows]);

  useEffect(() => {
    if (selectedPeriod === "__all__") return;
    if (!periodOptions.some((option) => option.key === selectedPeriod)) {
      setSelectedPeriod("__all__");
    }
  }, [selectedPeriod, periodOptions]);

  const selectedSegmentRow = hasSegmentFacets
    ? backtestingSegmentRowForIndependentFilters(
      segmentRows,
      segmentCascadeRows,
      segmentBreakdownRows,
      segmentColumns,
      selectedSegmentFilters,
    )
    : selectedSegment === "__all__"
      ? null
      : primarySegmentRows.find((row) => backtestingSegmentKey(row, segmentColumns) === selectedSegment) ?? null;
  const selectedSegmentIsCascade = Boolean(selectedSegmentRow && backtestingSegmentLevel(selectedSegmentRow));
  const selectedSegmentIsBreakdown = Boolean(!selectedSegmentIsCascade && selectedSegmentRow && previewCellValue(selectedSegmentRow.segment_column));
  const selectedSegmentFilterColumns = useMemo(
    () => segmentColumns.filter((column) => selectedSegmentFilters[column]),
    [segmentColumns, selectedSegmentFilters],
  );
  const periodRowMatchesSelectedSegment = useCallback(
    (row: Record<string, unknown>) => {
      if (selectedSegmentFilterColumns.length) {
        return backtestingRowMatchesSegmentFilters(
          row,
          selectedSegmentFilters,
          selectedSegmentFilterColumns,
        );
      }
      return selectedSegment === "__all__" || backtestingSegmentKey(row, segmentColumns) === selectedSegment;
    },
    [segmentColumns, selectedSegment, selectedSegmentFilterColumns, selectedSegmentFilters],
  );
  const periodOptionsForSelectedScope = useMemo(() => {
    const scopedRows = selectedSegmentRow
      ? (selectedSegmentIsCascade ? periodSegmentCascadeRowsRaw : selectedSegmentIsBreakdown ? periodSegmentBreakdownRowsRaw : periodSegmentRowsRaw)
        .filter(periodRowMatchesSelectedSegment)
      : periodRowsRaw;
    const availableKeys = new Set(
      scopedRows
        .filter(backtestingHasPeriodValue)
        .map(backtestingPeriodKey),
    );
    return periodOptions.filter((option) => availableKeys.has(option.key));
  }, [
    periodOptions,
    periodRowsRaw,
    periodSegmentBreakdownRowsRaw,
    periodSegmentCascadeRowsRaw,
    periodSegmentRowsRaw,
    selectedSegmentIsBreakdown,
    selectedSegmentIsCascade,
    selectedSegmentRow,
    periodRowMatchesSelectedSegment,
  ]);

  const selectedPeriodRow = selectedPeriod === "__all__"
    ? null
    : selectedSegmentRow
      ? (selectedSegmentIsCascade ? periodSegmentCascadeRowsRaw : selectedSegmentIsBreakdown ? periodSegmentBreakdownRowsRaw : periodSegmentRowsRaw)
        .find((row) => periodRowMatchesSelectedSegment(row) && backtestingPeriodKey(row) === selectedPeriod) ?? null
      : periodRowsRaw.find((row) => backtestingPeriodKey(row) === selectedPeriod) ?? null;
  const selectedSummary = selectedPeriod !== "__all__"
    ? selectedPeriodRow ?? {}
    : selectedSegmentRow ?? (isPlainRecord(report.summary) ? report.summary : {});
  const selectedConfusion = selectedPeriod !== "__all__"
    ? selectedPeriodRow && isPlainRecord(selectedPeriodRow.confusion_matrix)
      ? selectedPeriodRow.confusion_matrix
      : null
    : selectedSegmentRow && isPlainRecord(selectedSegmentRow.confusion_matrix)
      ? selectedSegmentRow.confusion_matrix
      : isPlainRecord(report.confusion_matrix)
        ? report.confusion_matrix
        : null;
  const comparisonRows = segmentRows.map(flattenBacktestingMetricRow);
  const cascadeComparisonRows = segmentCascadeRows.map(flattenBacktestingMetricRow);
  const breakdownComparisonRows = segmentBreakdownRows.map(flattenBacktestingMetricRow);
  const periodRows = periodRowsRaw.map(flattenBacktestingMetricRow);
  const periodSegmentRows = periodSegmentRowsRaw.map(flattenBacktestingMetricRow);
  const periodSegmentCascadeRows = periodSegmentCascadeRowsRaw.map(flattenBacktestingMetricRow);
  const periodSegmentBreakdownRows = periodSegmentBreakdownRowsRaw.map(flattenBacktestingMetricRow);
  const segmentScopedPeriodRows = selectedSegmentRow
    ? (selectedSegmentIsCascade ? periodSegmentCascadeRows : selectedSegmentIsBreakdown ? periodSegmentBreakdownRows : periodSegmentRows)
      .filter((row) => backtestingSegmentKey(row, segmentColumns) === selectedSegment)
    : periodSegmentRows;
  const segmentScopedAggregateRows = selectedPeriod === "__all__"
    ? selectedSegmentRow
      ? (selectedSegmentIsCascade ? cascadeComparisonRows : selectedSegmentIsBreakdown ? breakdownComparisonRows : comparisonRows)
        .filter((row) => backtestingSegmentKey(row, segmentColumns) === selectedSegment)
      : comparisonRows
    : [];
  const visiblePeriodSegmentRows = segmentScopedPeriodRows.filter((row) =>
    selectedPeriod === "__all__" ? true : backtestingPeriodKey(row) === selectedPeriod,
  );
  const visibleSegmentComparisonRows = visiblePeriodSegmentRows.length
    ? [...segmentScopedAggregateRows, ...visiblePeriodSegmentRows]
    : segmentScopedAggregateRows;
  const visiblePeriodRows = periodRows.filter((row) =>
    selectedPeriod === "__all__" ? true : backtestingPeriodKey(row) === selectedPeriod,
  );
  const visiblePeriodRowsWithSummary = selectedSegmentRow === null && selectedPeriod === "__all__" && periodRows.length
    ? [{ ...flattenBacktestingMetricRow(isPlainRecord(report.summary) ? report.summary : {}), period: BACKTESTING_GENERAL_PERIOD_LABEL }, ...visiblePeriodRows]
    : visiblePeriodRows;
  const visibleBreakdownComparisonRows = selectedPeriod === "__all__"
    ? breakdownComparisonRows
    : periodSegmentBreakdownRows.filter((row) => backtestingPeriodKey(row) === selectedPeriod);
  const facetComparisonSourceRows = selectedPeriod === "__all__"
    ? comparisonRows
    : periodSegmentRows.filter((row) => backtestingPeriodKey(row) === selectedPeriod);
  const visibleFacetComparisonRows = hasSegmentFacets
    ? facetComparisonSourceRows.filter((row) =>
      backtestingRowMatchesSegmentFilters(row, selectedSegmentFilters, segmentColumns),
    )
    : [];
  const cascadeRowsForActivePeriod = selectedPeriod === "__all__"
    ? cascadeComparisonRows
    : periodSegmentCascadeRows.filter((row) => backtestingPeriodKey(row) === selectedPeriod);
  const selectedCascadeDepth = selectedSegmentIsCascade && selectedSegmentRow
    ? backtestingSegmentLevel(selectedSegmentRow)
    : backtestingSelectedCascadeDepth(selectedSegmentFilters, segmentColumns);
  const cascadeTableLevel = Math.min(Math.max(selectedCascadeDepth + 1, 1), Math.max(segmentColumns.length, 1));
  const cascadeParentColumns = segmentColumns.slice(0, selectedCascadeDepth);
  const selectedCascadeRows = selectedSegmentIsCascade
    ? cascadeRowsForActivePeriod.filter((row) => backtestingSegmentKey(row, segmentColumns) === selectedSegment)
    : [];
  const visibleCascadeChildrenRows = hasSegmentCascade
    ? cascadeRowsForActivePeriod.filter((row) =>
      backtestingSegmentLevel(row) === cascadeTableLevel &&
      backtestingRowMatchesSegmentFilters(row, selectedSegmentFilters, cascadeParentColumns) &&
      backtestingSegmentKey(row, segmentColumns) !== selectedSegment,
    )
    : [];
  const visibleCascadeComparisonRows = hasSegmentCascade
    ? [...selectedCascadeRows, ...visibleCascadeChildrenRows]
    : [];
  // Period filters select the active cut for cards and tables. Charts keep the
  // complete segment history and only use selectedPeriod as a visual marker.
  const historicalChartRows = sortBacktestingPeriodRows(
    selectedSegmentRow && segmentScopedPeriodRows.length
      ? segmentScopedPeriodRows
      : Object.keys(selectedSegmentFilters).length
        ? []
        : periodRows,
  );
  const selectedSegmentLabel = selectedSegmentRow
    ? backtestingSegmentLabel(selectedSegmentRow, segmentColumns)
    : segmentColumns
      .filter((column) => selectedSegmentFilters[column])
      .map((column) => `${column}: ${selectedSegmentFilters[column]}`)
      .join(" · ");
  const segmentScopeLabel = selectedSegmentLabel ? `Segmento · ${selectedSegmentLabel}` : "General";
  const selectedPeriodLabel = selectedPeriod === "__all__"
    ? ""
    : periodOptionsForSelectedScope.find((option) => option.key === selectedPeriod)?.label ?? selectedPeriod;
  const scopeLabel = selectedPeriodLabel ? `${segmentScopeLabel} · ${selectedPeriodLabel}` : segmentScopeLabel;
  const hasSelectedScopeData = selectedPeriod === "__all__"
    ? !Object.keys(selectedSegmentFilters).length || Boolean(selectedSegmentRow)
    : Boolean(selectedPeriodRow);
  const verdict = modelBacktestingVerdict(selectedSummary);
  const VerdictIcon = verdict.Icon;
  const primaryMetricKeys = visibleBacktestingMetricKeys(selectedSummary, BACKTESTING_PRIMARY_METRICS);
  const secondaryMetricKeys = visibleBacktestingMetricKeys(selectedSummary, BACKTESTING_SECONDARY_METRICS);
  const [trendMetric, setTrendMetric] = useState("auc");
  useEffect(() => {
    const availableMetric = BACKTESTING_TREND_METRICS.find((metric) =>
      historicalChartRows.some((row) => numericMetric(row[metric]) !== null),
    );
    if (availableMetric && !historicalChartRows.some((row) => numericMetric(row[trendMetric]) !== null)) {
      setTrendMetric(availableMetric);
    }
  }, [historicalChartRows, trendMetric]);
  const hasAnalysisFilters = segmentOptions.length > 0 || periodOptionsForSelectedScope.length > 0;
  const showLegacyInlineFilters = false;
  // Kept for the legacy inline branch below, which remains disabled while
  // exported historical report markup is migrated to the same sidebar model.
  const manySegments = segmentOptions.length > 6;
  const quickSegmentOptions = manySegments ? [] : segmentOptions.slice(0, 4);
  const filteredSegmentOptions = useMemo(() => {
    const search = segmentSearch.trim().toLowerCase();
    if (!search) return segmentOptions;
    return segmentOptions.filter((option) => option.label.toLowerCase().includes(search));
  }, [segmentOptions, segmentSearch]);
  const selectedSegmentFilterCount = segmentColumns.filter((column) => selectedSegmentFilters[column]).length;
  const periodOptionKeysForSelectedScope = useMemo(
    () => new Set(periodOptionsForSelectedScope.map((option) => option.key)),
    [periodOptionsForSelectedScope],
  );
  const visiblePeriodFilterOptions = showOnlyCompatibleFilters && selectedSegmentFilterCount > 0
    ? periodOptions.filter((option) => periodOptionKeysForSelectedScope.has(option.key))
    : periodOptions;
  const cascadeOptionState = useCallback(
    (row: Record<string, unknown>) => {
      const level = backtestingSegmentLevel(row);
      const pathColumns = segmentColumns.slice(0, level);
      const selectedPathDepth = backtestingSelectedCascadeDepth(selectedSegmentFilters, segmentColumns);
      const active =
        selectedPathDepth >= level &&
        pathColumns.every((column) =>
          selectedSegmentFilters[column] === backtestingSegmentValueKey(row[column]),
        );
      const compatible = pathColumns.every((column) =>
        !selectedSegmentFilters[column] ||
        selectedSegmentFilters[column] === backtestingSegmentValueKey(row[column]),
      );
      return { active, compatible };
    },
    [segmentColumns, selectedSegmentFilters],
  );
  const hierarchyOptionIsCompatible = useCallback(
    (column: string, optionKey: string) =>
      segmentRows.some((row) =>
        backtestingSegmentValueKey(row[column]) === optionKey &&
        segmentColumns.every((candidateColumn) =>
          candidateColumn === column ||
          !selectedSegmentFilters[candidateColumn] ||
          backtestingSegmentValueKey(row[candidateColumn]) === selectedSegmentFilters[candidateColumn],
        ),
      ),
    [segmentColumns, segmentRows, selectedSegmentFilters],
  );
  const facetOptionState = useCallback(
    (column: string, row: Record<string, unknown>) => {
      const valueKey = backtestingSegmentValueKey(row.segment_value);
      const candidateFilters = { ...selectedSegmentFilters, [column]: valueKey };
      const active = selectedSegmentFilters[column] === valueKey;
      const matchingRows = segmentRows.filter((segmentRow) =>
        backtestingRowMatchesSegmentFilters(segmentRow, candidateFilters, segmentColumns),
      );
      const compatible = active || segmentRows.length === 0 || matchingRows.length > 0;
      const otherActiveColumns = segmentColumns.filter(
        (candidateColumn) => candidateColumn !== column && selectedSegmentFilters[candidateColumn],
      );
      const count = otherActiveColumns.length
        ? matchingRows.reduce((total, segmentRow) => total + (numericMetric(segmentRow.rows) ?? 0), 0)
        : numericMetric(row.rows);
      const detail = otherActiveColumns.length && compatible
        ? `${matchingRows.length} ${matchingRows.length === 1 ? "combinación compatible" : "combinaciones compatibles"}`
        : undefined;
      return { active, compatible, count, detail };
    },
    [segmentColumns, segmentRows, selectedSegmentFilters],
  );
  const filterSidebar = hasAnalysisFilters ? (
    <aside
      className="min-w-0 rounded-xl border border-brand-300/55 bg-bg-panel p-3 shadow-sm xl:sticky xl:top-3 xl:max-h-[calc(100vh-2rem)] xl:overflow-y-auto xl:[scrollbar-gutter:stable]"
      data-testid="backtesting-filter-sidebar"
      aria-label={tr("Filtros del dashboard de backtesting", "Backtesting dashboard filters")}
    >
      <div className="flex items-start gap-2.5 border-b border-line pb-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-brand-300/70 bg-brand-500/10 text-brand-500">
          <GitBranch className="h-4 w-4" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-brand-500"><T es={"Filtros"} en={"Filters"} /></div>
          <div className="mt-0.5 text-sm font-semibold text-ink-primary"><T es={"Explorar resultados"} en={"Explore results"} /></div>
          <div className="mt-1 line-clamp-2 text-[10px] leading-4 text-ink-muted" title={scopeLabel}>
            {scopeLabel}
          </div>
        </div>
      </div>

      <button
        type="button"
        className={
          "mt-3 flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left text-xs font-bold transition " +
          (selectedSegmentFilterCount === 0 && selectedPeriod === "__all__"
            ? "border-brand-500 bg-brand-500 text-white shadow-sm"
            : "border-line bg-bg-input text-ink-secondary hover:border-brand-300 hover:text-ink-primary")
        }
        onClick={() => {
          resetSelectedSegment();
          setSelectedPeriod("__all__");
        }}
      >
        <span><T es={"Vista general"} en={"Overview"} /></span>
        {selectedSegmentFilterCount === 0 && selectedPeriod === "__all__" && <CheckCircle2 className="h-3.5 w-3.5" />}
      </button>

      <button
        type="button"
        role="switch"
        aria-checked={showOnlyCompatibleFilters}
        data-testid="backtesting-compatible-only-toggle"
        className={
          "mt-2.5 flex w-full items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-left transition " +
          (showOnlyCompatibleFilters
            ? "border-brand-400 bg-brand-500/10"
            : "border-line bg-bg-input/60 hover:border-brand-300")
        }
        onClick={() => setShowOnlyCompatibleFilters((current) => !current)}
      >
        <span className="min-w-0">
          <span className="block text-xs font-semibold text-ink-primary"><T es={"Solo coincidentes"} en={"Matching only"} /></span>
          <span className="mt-0.5 block text-[9px] leading-3.5 text-ink-muted">
            <T es={"Oculta opciones fuera del corte activo."} en={"Hides options outside the active slice."} />
          </span>
        </span>
        <span
          className={
            "relative h-5 w-9 shrink-0 rounded-full border transition " +
            (showOnlyCompatibleFilters
              ? "border-brand-500 bg-brand-500"
              : "border-line bg-bg-panel")
          }
          aria-hidden="true"
        >
          <span
            className={
              "absolute top-0.5 h-3.5 w-3.5 rounded-full bg-white shadow-sm transition-transform " +
              (showOnlyCompatibleFilters ? "translate-x-[17px]" : "translate-x-0.5")
            }
          />
        </span>
      </button>

      <div className="mt-3 space-y-2.5">
        {periodOptions.length > 0 && (
          <BacktestingFilterGroup
            title={tr("Período", "Period")}
            eyebrow="Tiempo"
            count={visiblePeriodFilterOptions.length}
          >
            <select
              aria-label={tr("Período del reporte", "Reporting period")}
              className="h-10 w-full rounded-lg border border-line bg-bg-input px-2.5 text-xs font-semibold text-ink-primary outline-none focus:border-brand-400"
              value={selectedPeriod}
              onChange={(event) => setSelectedPeriod(event.target.value || "__all__")}
            >
              <option value="__all__"><T es={"Todos los períodos"} en={"All periods"} /></option>
              {visiblePeriodFilterOptions.map((option) => (
                <option
                  key={option.key}
                  value={option.key}
                  data-compatible={periodOptionKeysForSelectedScope.has(option.key) ? "true" : "false"}
                >
                  {option.label}
                </option>
              ))}
            </select>
          </BacktestingFilterGroup>
        )}

        {segmentOptions.length > 0 && (
          <section className="rounded-xl border border-line bg-bg-panel/80 p-2.5">
            <div className="flex items-center justify-between gap-2 px-1">
              <div>
                <div className="text-[9px] font-bold uppercase tracking-[0.16em] text-ink-muted"><T es={"Población"} en={"Population"} /></div>
                <div className="mt-0.5 text-[11px] font-semibold text-ink-primary"><T es={"Segmentos"} en={"Segments"} /></div>
              </div>
              <span className="rounded-md border border-line bg-bg-input px-1.5 py-0.5 font-mono text-[9px] font-semibold text-ink-muted">
                {selectedSegmentFilterCount}/{segmentColumns.length}
              </span>
            </div>
            <div className="mt-2">
              <BacktestingFilterOption
                label={tr("Todos los segmentos", "All segments")}
                active={selectedSegmentFilterCount === 0}
                onClick={resetSelectedSegment}
                optionKey="__all_segments__"
              />
            </div>
          </section>
        )}

        {!hasSegmentFacets && hasSegmentCascade && segmentCascadeGroups.map((group, index) => {
          const visibleRows = showOnlyCompatibleFilters
            ? group.rows.filter((row) => cascadeOptionState(row).compatible)
            : group.rows;
          return (
            <BacktestingFilterGroup
              key={group.column}
              title={group.column}
              eyebrow={`Segmento ${index + 1}`}
              count={visibleRows.length}
            >
              {visibleRows.map((row) => {
              const optionKey = backtestingSegmentKey(row, segmentColumns);
              const state = cascadeOptionState(row);
              const level = backtestingSegmentLevel(row);
              const parentDetail = backtestingSegmentParts(row, segmentColumns)
                .slice(0, Math.max(0, level - 1))
                .map((part) => part.value)
                .join(" › ");
              return (
                <BacktestingFilterOption
                  key={optionKey}
                  label={backtestingSegmentValueLabel(row.segment_value)}
                  detail={parentDetail || undefined}
                  count={numericMetric(row.rows)}
                  active={state.active}
                  compatible={state.compatible}
                  onClick={() => {
                    if (state.active) {
                      resetSelectedSegment();
                      return;
                    }
                    selectSegmentCascadeRow(row);
                  }}
                  optionKey={optionKey}
                />
              );
              })}
            </BacktestingFilterGroup>
          );
        })}

        {hasSegmentFacets && segmentBreakdownGroups.map((group, index) => {
          const visibleRows = showOnlyCompatibleFilters
            ? group.rows.filter((row) => facetOptionState(group.column, row).compatible)
            : group.rows;
          return (
            <BacktestingFilterGroup
              key={group.column}
              title={group.column}
              eyebrow={`Segmento ${index + 1}`}
              count={visibleRows.length}
            >
              {visibleRows.map((row) => {
                const valueKey = backtestingSegmentValueKey(row.segment_value);
                const optionState = facetOptionState(group.column, row);
                return (
                  <BacktestingFilterOption
                    key={`${group.column}:${valueKey}`}
                    label={backtestingSegmentValueLabel(row.segment_value)}
                    detail={optionState.detail}
                    count={optionState.count}
                    active={optionState.active}
                    compatible={optionState.compatible}
                    onClick={() => selectSegmentFacet(group.column, valueKey)}
                    optionKey={valueKey}
                  />
                );
              })}
            </BacktestingFilterGroup>
          );
        })}

        {hasSegmentHierarchy && segmentDimensionGroups.map((group, index) => {
          const selectedValue = selectedSegmentFilters[group.column] ?? "";
          const visibleOptions = showOnlyCompatibleFilters
            ? group.options.filter((option) => hierarchyOptionIsCompatible(group.column, option.key))
            : group.options;
          return (
            <BacktestingFilterGroup
              key={group.column}
              title={group.column}
              eyebrow={`Segmento ${index + 1}`}
              count={visibleOptions.length}
            >
              {visibleOptions.map((option) => (
                <BacktestingFilterOption
                  key={option.key}
                  label={option.label}
                  count={option.count}
                  active={selectedValue === option.key}
                  compatible={hierarchyOptionIsCompatible(group.column, option.key)}
                  onClick={() => {
                    if (selectedValue === option.key) {
                      resetSelectedSegment();
                      return;
                    }
                    selectSegmentDimension(group.column, index, option.key);
                  }}
                  optionKey={option.key}
                />
              ))}
            </BacktestingFilterGroup>
          );
        })}

        {!hasSegmentCascade && !hasSegmentFacets && !hasSegmentHierarchy && segmentOptions.length > 0 && (
          <BacktestingFilterGroup
            title={segmentColumns[0] ?? "Segmento"}
            eyebrow="Segmento"
            count={segmentOptions.length}
          >
            {segmentOptions.length > 8 && (
              <label className="mb-2 flex h-9 items-center gap-2 rounded-lg border border-line bg-bg-input px-2.5">
                <Search className="h-3.5 w-3.5 shrink-0 text-ink-muted" />
                <input
                  className="min-w-0 flex-1 bg-transparent text-xs text-ink-primary outline-none placeholder:text-ink-muted"
                  value={segmentSearch}
                  onChange={(event) => setSegmentSearch(event.target.value)}
                  placeholder={tr("Buscar...", "Search...")}
                  aria-label={tr("Buscar segmento", "Search segment")}
                />
              </label>
            )}
            {filteredSegmentOptions.map((option) => (
              <BacktestingFilterOption
                key={option.key}
                label={option.label}
                count={option.count}
                active={selectedSegment === option.key}
                onClick={() => {
                  if (selectedSegment === option.key) {
                    resetSelectedSegment();
                    return;
                  }
                  setSelectedSegment(option.key);
                  setSelectedSegmentFilters(backtestingSegmentFiltersFromRow(option.row, segmentColumns));
                }}
                optionKey={option.key}
              />
            ))}
          </BacktestingFilterGroup>
        )}
      </div>

      <div className="mt-3 rounded-lg border border-line bg-bg-input/60 px-2.5 py-2 text-[9px] leading-4 text-ink-muted">
        {showOnlyCompatibleFilters
          ? tr("Solo se muestran posibilidades compatibles con el corte activo.", "Only possibilities compatible with active cutting are shown.")
          : tr("Todas las posibilidades permanecen visibles. Las compatibles conservan contraste y la ruta activa se resalta.", "All possibilities remain visible. Compatible ones retain contrast and the active route is highlighted.")}
      </div>
    </aside>
  ) : null;

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-line bg-bg-panel p-4 shadow-sm">
        <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
          <div className="flex min-w-0 items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-brand-300 bg-brand-500/10 text-brand-500">
              <Activity className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="text-base font-semibold text-ink-primary"><T es={"Backtesting del modelo"} en={"Model backtesting"} /></div>
              <label className="mt-2 block max-w-xl">
                <span className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                  <T es={"Nombre del reporte"} en={"Report name"} />
                </span>
                <input
                  type="text"
                  value={reportName}
                  maxLength={120}
                  aria-label={tr("Nombre del reporte de backtesting", "Backtesting report name")}
                  placeholder={tr("Ej. Backtesting originación cartera julio", "E.g. July portfolio origination backtesting")}
                  className="h-9 w-full rounded-lg border border-line bg-bg-input px-3 text-sm font-semibold text-ink-primary outline-none transition-colors placeholder:text-ink-muted focus:border-brand-400 focus:ring-2 focus:ring-brand-500/10"
                  onChange={(event) => setReportName(event.target.value)}
                />
                <span className="mt-1 block text-[10px] leading-4 text-ink-muted">
                  <T es={"Se usará como título y para identificar el archivo HTML."} en={"It will be used as a title and to identify the HTML file."} />
                </span>
              </label>
              <div className="mt-1 text-sm text-ink-muted">
                <T es={"Vista activa:"} en={"Active view:"} /> <span className="font-semibold text-ink-secondary">{scopeLabel}</span>
              </div>
              <div className={`mt-3 inline-flex max-w-full items-start gap-2 rounded-xl border px-3 py-2 text-xs ${verdict.className}`}>
                <VerdictIcon className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  <span className="font-semibold">{verdict.label}</span>
                  <span className="ml-1 opacity-80">{verdict.detail}</span>
                </span>
              </div>
            </div>
          </div>
          <button
            type="button"
            className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-lg border border-brand-300 bg-brand-500/10 px-3 text-xs font-bold text-brand-600 shadow-sm transition-colors hover:border-brand-500 hover:bg-brand-500 hover:text-white dark:border-brand-500/40 dark:text-brand-300"
            onClick={() => downloadBacktestingHtmlReport(report, reportName)}
          >
            <Download className="h-4 w-4" />
            <T es={"Descargar HTML"} en={"Download HTML"} />
          </button>
        </div>

        {/* Navigation lives in the persistent dashboard sidebar below. */}
        {showLegacyInlineFilters && hasAnalysisFilters && (
          <div className="mt-4 rounded-xl border border-brand-300/60 bg-brand-500/10 p-3 shadow-sm dark:border-brand-500/30 dark:bg-brand-500/10">
            <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
              <div className="flex items-start gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-brand-300/70 bg-bg-panel text-brand-500 dark:border-brand-500/40">
                  <GitBranch className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-brand-500"><T es={"Filtro de análisis"} en={"Analysis filter"} /></div>
                  <div className="mt-0.5 text-sm font-semibold text-ink-primary">
                    <T es={"Cambia entre resultado general, períodos y segmentos sin perder contexto."} en={"Switch between overall results, periods and segments without losing context."} />
                  </div>
                  <div className="mt-1 text-xs text-ink-muted">
                    <T es={"Activo ahora:"} en={"Active now:"} /> <span className="font-semibold text-ink-secondary">{scopeLabel}</span>
                  </div>
                </div>
              </div>
              <div className="flex flex-col gap-2 xl:min-w-[520px]">
              {periodOptionsForSelectedScope.length > 0 && (
                <div className="grid gap-2 sm:grid-cols-[92px_1fr] sm:items-center">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-brand-500"><T es={"Período"} en={"Period"} /></div>
                  <select
                    aria-label={tr("Período del reporte", "Reporting period")}
                    className="h-10 min-w-0 rounded-lg border border-line bg-bg-panel px-3 text-xs font-bold text-ink-primary shadow-sm outline-none focus:border-brand-400"
                    value={selectedPeriod}
                    onChange={(event) => setSelectedPeriod(event.target.value || "__all__")}
                  >
                    <option value="__all__"><T es={"Todos los períodos"} en={"All periods"} /></option>
                    {periodOptionsForSelectedScope.map((option) => (
                      <option key={option.key} value={option.key}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {segmentOptions.length > 0 && (
                hasSegmentCascade ? (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="mr-auto text-[10px] font-bold uppercase tracking-wider text-brand-500">
                        <T es={"Segmentos"} en={"Segments"} />
                      </span>
                      <button
                        type="button"
                        className={
                          "h-9 rounded-lg border px-3 text-xs font-bold transition-colors " +
                          (selectedSegment === "__all__"
                            ? "border-brand-500 bg-brand-500 text-white shadow-sm"
                            : "border-line bg-bg-panel text-ink-secondary hover:border-brand-300 hover:text-ink-primary")
                        }
                        onClick={resetSelectedSegment}
                      >
                        <T es={"Todo"} en={"All"} />
                      </button>
                    </div>
                    <div className="grid gap-2 md:grid-cols-2">
                      {segmentCascadeGroups.map((group, index) => {
                        const selectedValue = selectedSegmentFilters[group.column] ?? "";
                        const previousValue = index > 0 ? selectedSegmentFilters[segmentColumns[index - 1] ?? ""] : "";
                        const isWaitingForParent = index > 0 && !previousValue;
                        return (
                          <div key={group.column} className="rounded-xl border border-line bg-bg-panel p-2 shadow-sm">
                            <div className="flex items-center justify-between gap-2 px-1">
                              <div className="min-w-0">
                                <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                                  <T es={"Segmento"} en={"Segment"} /> {index + 1}
                                </div>
                                <div className="truncate font-mono text-[11px] font-semibold text-ink-primary">{group.column}</div>
                              </div>
                              <span className="rounded-md border border-line bg-bg-input px-2 py-1 text-[10px] font-semibold text-ink-muted">
                                {group.rows.length}
                              </span>
                            </div>
                            <div className="mt-2 max-h-32 space-y-1 overflow-y-auto pr-1">
                              {isWaitingForParent ? (
                                <div className="rounded-lg border border-dashed border-line px-3 py-3 text-center text-xs text-ink-muted">
                                  <T es="Sin selección previa." en="No previous selection." />
                                </div>
                              ) : group.rows.length === 0 ? (
                                <div className="rounded-lg border border-dashed border-line px-3 py-3 text-center text-xs text-ink-muted">
                                  <T es={"Sin opciones para este corte."} en={"No options for this cut."} />
                                </div>
                              ) : (
                                group.rows.map((row) => {
                                  const optionKey = backtestingSegmentKey(row, segmentColumns);
                                  const valueKey = backtestingSegmentValueKey(row.segment_value);
                                  const label = backtestingSegmentValueLabel(row.segment_value);
                                  const isSelected = selectedValue === valueKey;
                                  return (
                                    <button
                                      key={optionKey}
                                      type="button"
                                      className={
                                        "flex w-full items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left text-xs font-semibold transition-colors " +
                                        (isSelected
                                          ? "border-brand-500 bg-brand-500/12 text-brand-600 dark:text-brand-300"
                                          : "border-transparent bg-transparent text-ink-secondary hover:border-line hover:bg-bg-hover/60 hover:text-ink-primary")
                                      }
                                      title={`${group.column}: ${label}`}
                                      onClick={() => selectSegmentCascadeRow(row)}
                                    >
                                      <span className="truncate">{label}</span>
                                      <span className="inline-flex items-center gap-1">
                                        <span className="font-mono text-[10px] text-ink-muted">{metricValue("rows", row.rows)}</span>
                                        {isSelected && <CheckCircle2 className="h-4 w-4 shrink-0" />}
                                      </span>
                                    </button>
                                  );
                                })
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : hasSegmentBreakdown ? (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="mr-auto text-[10px] font-bold uppercase tracking-wider text-brand-500">
                        <T es={"Segmentos"} en={"Segments"} />
                      </span>
                      <button
                        type="button"
                        className={
                          "h-9 rounded-lg border px-3 text-xs font-bold transition-colors " +
                          (selectedSegment === "__all__"
                            ? "border-brand-500 bg-brand-500 text-white shadow-sm"
                            : "border-line bg-bg-panel text-ink-secondary hover:border-brand-300 hover:text-ink-primary")
                        }
                        onClick={resetSelectedSegment}
                      >
                        <T es={"Todo"} en={"All"} />
                      </button>
                    </div>
                    <div className="grid gap-2 md:grid-cols-2">
                      {segmentBreakdownGroups.map((group, index) => (
                        <div key={group.column} className="rounded-xl border border-line bg-bg-panel p-2 shadow-sm">
                          <div className="flex items-center justify-between gap-2 px-1">
                            <div className="min-w-0">
                              <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                                <T es={"Segmento"} en={"Segment"} /> {index + 1}
                              </div>
                              <div className="truncate font-mono text-[11px] font-semibold text-ink-primary">{group.column}</div>
                            </div>
                            <span className="rounded-md border border-line bg-bg-input px-2 py-1 text-[10px] font-semibold text-ink-muted">
                              {group.rows.length}
                            </span>
                          </div>
                          <div className="mt-2 max-h-32 space-y-1 overflow-y-auto pr-1">
                            <button
                              type="button"
                              className={
                                "flex w-full items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left text-xs font-semibold transition-colors " +
                                (selectedSegment === "__all__"
                                  ? "border-brand-500 bg-brand-500/12 text-brand-600 dark:text-brand-300"
                                  : "border-transparent bg-transparent text-ink-secondary hover:border-line hover:bg-bg-hover/60 hover:text-ink-primary")
                              }
                              onClick={resetSelectedSegment}
                            >
                              <span className="truncate"><T es="General" en="Overall" /></span>
                              {selectedSegment === "__all__" && <CheckCircle2 className="h-4 w-4 shrink-0" />}
                            </button>
                            {group.rows.map((row) => {
                              const optionKey = backtestingSegmentKey(row, segmentColumns);
                              const label = backtestingSegmentValueLabel(row.segment_value);
                              return (
                                <button
                                  key={optionKey}
                                  type="button"
                                  className={
                                    "flex w-full items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left text-xs font-semibold transition-colors " +
                                    (selectedSegment === optionKey
                                      ? "border-brand-500 bg-brand-500/12 text-brand-600 dark:text-brand-300"
                                      : "border-transparent bg-transparent text-ink-secondary hover:border-line hover:bg-bg-hover/60 hover:text-ink-primary")
                                  }
                                  title={`${group.column}: ${label}`}
                                  onClick={() => {
                                    setSelectedSegment(optionKey);
                                    setSelectedSegmentFilters({});
                                    setSegmentSearch("");
                                  }}
                                >
                                  <span className="truncate">{label}</span>
                                  <span className="inline-flex items-center gap-1">
                                    <span className="font-mono text-[10px] text-ink-muted">{metricValue("rows", row.rows)}</span>
                                    {selectedSegment === optionKey && <CheckCircle2 className="h-4 w-4 shrink-0" />}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : hasSegmentHierarchy ? (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="mr-auto text-[10px] font-bold uppercase tracking-wider text-brand-500">
                        <T es={"Segmento"} en={"Segment"} />
                      </span>
                      <button
                        type="button"
                        className={
                          "h-9 rounded-lg border px-3 text-xs font-bold transition-colors " +
                          (selectedSegment === "__all__"
                            ? "border-brand-500 bg-brand-500 text-white shadow-sm"
                            : "border-line bg-bg-panel text-ink-secondary hover:border-brand-300 hover:text-ink-primary")
                        }
                        onClick={resetSelectedSegment}
                      >
                        <T es="General" en="Overall" />
                      </button>
                      <span className="inline-flex h-9 items-center rounded-lg border border-line bg-bg-panel px-3 text-[11px] font-bold text-ink-secondary shadow-sm">
                        {segmentOptions.length} <T es={"combinaciones"} en={"combinations"} />
                      </span>
                    </div>
                    <div className="grid gap-2 md:grid-cols-2">
                      {segmentDimensionGroups.map((group, index) => {
                        const selectedValue = selectedSegmentFilters[group.column] ?? "";
                        const previousValue = index > 0 ? selectedSegmentFilters[segmentColumns[index - 1] ?? ""] : "";
                        const isWaitingForParent = index > 0 && !previousValue;
                        return (
                          <div key={group.column} className="rounded-xl border border-line bg-bg-panel p-2 shadow-sm">
                            <div className="flex items-center justify-between gap-2 px-1">
                              <div className="min-w-0">
                                <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                                  <T es={"Segmento"} en={"Segment"} /> {index + 1}
                                </div>
                                <div className="truncate font-mono text-[11px] font-semibold text-ink-primary">{group.column}</div>
                              </div>
                              <span className="rounded-md border border-line bg-bg-input px-2 py-1 text-[10px] font-semibold text-ink-muted">
                                {group.options.length}
                              </span>
                            </div>
                            <div className="mt-2 max-h-32 space-y-1 overflow-y-auto pr-1">
                              {isWaitingForParent ? (
                                <div className="rounded-lg border border-dashed border-line px-3 py-3 text-center text-xs text-ink-muted">
                                  <T es="Sin selección previa." en="No previous selection." />
                                </div>
                              ) : group.options.length === 0 ? (
                                <div className="rounded-lg border border-dashed border-line px-3 py-3 text-center text-xs text-ink-muted">
                                  <T es={"Sin opciones."} en={"No options."} />
                                </div>
                              ) : (
                                group.options.map((option) => (
                                  <button
                                    key={option.key}
                                    type="button"
                                    className={
                                      "flex w-full items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left text-xs font-semibold transition-colors " +
                                      (selectedValue === option.key
                                        ? "border-brand-500 bg-brand-500/12 text-brand-600 dark:text-brand-300"
                                        : "border-transparent bg-transparent text-ink-secondary hover:border-line hover:bg-bg-hover/60 hover:text-ink-primary")
                                    }
                                    title={`${group.column}: ${option.label}`}
                                    onClick={() => selectSegmentDimension(group.column, index, option.key)}
                                  >
                                    <span className="truncate">{option.label}</span>
                                    <span className="inline-flex items-center gap-1">
                                      <span className="text-[10px] text-ink-muted">{option.count}</span>
                                      {selectedValue === option.key && <CheckCircle2 className="h-4 w-4 shrink-0" />}
                                    </span>
                                  </button>
                                ))
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2 xl:justify-end">
                    <span className="mr-auto text-[10px] font-bold uppercase tracking-wider text-brand-500 xl:mr-0">
                      <T es={"Segmento"} en={"Segment"} />
                    </span>
                    <button
                      type="button"
                      className={
                        "h-10 rounded-lg border px-3 text-xs font-bold transition-colors " +
                        (selectedSegment === "__all__"
                          ? "border-brand-500 bg-brand-500 text-white shadow-sm"
                          : "border-line bg-bg-panel text-ink-secondary hover:border-brand-300 hover:text-ink-primary")
                      }
                      onClick={resetSelectedSegment}
                    >
                      <T es="General" en="Overall" />
                    </button>
                    {quickSegmentOptions.map((option) => (
                      <button
                        key={option.key}
                        type="button"
                        className={
                          "h-10 max-w-[160px] rounded-lg border px-3 text-xs font-bold transition-colors " +
                          (selectedSegment === option.key
                            ? "border-brand-500 bg-brand-500 text-white shadow-sm"
                            : "border-line bg-bg-panel text-ink-secondary hover:border-brand-300 hover:text-ink-primary")
                        }
                        title={option.label}
                        onClick={() => setSelectedSegment(option.key)}
                      >
                        <span className="block truncate">{option.label}</span>
                      </button>
                    ))}
                    {!manySegments && segmentOptions.length > quickSegmentOptions.length && (
                      <select
                        className="h-10 min-w-[190px] rounded-lg border border-line bg-bg-panel px-3 text-xs font-bold text-ink-primary shadow-sm outline-none focus:border-brand-400"
                        value={selectedSegment === "__all__" ? "" : selectedSegment}
                        onChange={(event) => setSelectedSegment(event.target.value || "__all__")}
                      >
                        <option value=""><T es={"Elegir otro segmento"} en={"Choose another segment"} /></option>
                        {segmentOptions.map((option) => (
                          <option key={option.key} value={option.key}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    )}
                    {manySegments && (
                      <span className="inline-flex h-10 items-center rounded-lg border border-line bg-bg-panel px-3 text-xs font-bold text-ink-secondary shadow-sm">
                        {segmentOptions.length} <T es={"segmentos"} en={"segments"} />
                      </span>
                    )}
                  </div>
                )
              )}
              {manySegments && !hasSegmentCascade && !hasSegmentBreakdown && !hasSegmentHierarchy && (
                <div className="rounded-xl border border-line bg-bg-panel p-2 shadow-sm">
                  <div className="flex h-10 items-center gap-2 rounded-lg border border-line bg-bg-input px-3">
                    <Search className="h-4 w-4 shrink-0 text-ink-muted" />
                    <input
                      className="min-w-0 flex-1 bg-transparent text-xs font-semibold text-ink-primary outline-none placeholder:text-ink-muted"
                      value={segmentSearch}
                      onChange={(event) => setSegmentSearch(event.target.value)}
                      placeholder={tr("Buscar segmento...", "Search segment...")}
                    />
                  </div>
                  <div className="mt-2 max-h-36 space-y-1 overflow-y-auto pr-1">
                    {filteredSegmentOptions.length === 0 ? (
                      <div className="rounded-lg border border-dashed border-line px-3 py-3 text-center text-xs text-ink-muted">
                        <T es={"No hay segmentos con ese texto."} en={"There are no segments with that text."} />
                      </div>
                    ) : (
                      filteredSegmentOptions.map((option) => (
                        <button
                          key={option.key}
                          type="button"
                          className={
                            "flex w-full items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left text-xs font-semibold transition-colors " +
                            (selectedSegment === option.key
                              ? "border-brand-500 bg-brand-500/12 text-brand-600 dark:text-brand-300"
                              : "border-transparent bg-transparent text-ink-secondary hover:border-line hover:bg-bg-hover/60 hover:text-ink-primary")
                          }
                          onClick={() => setSelectedSegment(option.key)}
                        >
                          <span className="truncate">{option.label}</span>
                          {selectedSegment === option.key && <CheckCircle2 className="h-4 w-4 shrink-0" />}
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
              </div>
            </div>
          </div>
        )}

        {!hasSelectedScopeData && (
          <div className="mt-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100">
            <T es={"No hay métricas calculadas para el corte seleccionado. Dagflow no reemplazará este resultado con el agregado general."} en={"There are no metrics calculated for the selected slice. Dagflow will not replace this result with the general aggregate."} />
          </div>
        )}

        {hasSelectedScopeData && primaryMetricKeys.length > 0 && (
          <div className="mt-4 grid gap-3 md:grid-cols-3">
            {primaryMetricKeys.map((key) => (
              <ModelMetricCard key={key} metricKey={key} value={selectedSummary[key]} prominent />
            ))}
          </div>
        )}
      </div>

      <div
        className={`grid items-start gap-4 ${hasAnalysisFilters ? "xl:grid-cols-[minmax(0,1fr)_280px] 2xl:grid-cols-[minmax(0,1fr)_300px]" : ""}`}
        data-testid="backtesting-dashboard-layout"
      >
        <div className="min-w-0 space-y-4">
      {hasSelectedScopeData && <div className="grid gap-4 xl:grid-cols-[1fr_1.08fr]">
        <div className="rounded-xl border border-line bg-bg-panel p-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-sm font-semibold text-ink-primary"><T es={"Indicadores operativos"} en={"Operational indicators"} /></div>
              <div className="mt-0.5 text-xs text-ink-muted"><T es={"Métricas del corte seleccionado para tomar acción."} en={"Metrics of the selected cut to take action."} /></div>
            </div>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2">
            {secondaryMetricKeys.map((key) => (
              <ModelMetricCard key={key} metricKey={key} value={selectedSummary[key]} />
            ))}
          </div>
        </div>

        {selectedConfusion && <BacktestingConfusionMatrix confusion={selectedConfusion} scopeLabel={scopeLabel} />}
      </div>}

      {historicalChartRows.length > 0 && (
        <BacktestingTrendChart
          rows={historicalChartRows}
          metricKey={trendMetric}
          onMetricKeyChange={setTrendMetric}
          scopeLabel={segmentScopeLabel}
          activePeriodKey={selectedPeriod === "__all__" ? undefined : selectedPeriod}
        />
      )}

      {historicalChartRows.length > 0 && (
        <BacktestingPopulationCharts
          rows={historicalChartRows}
          scopeLabel={segmentScopeLabel}
          activePeriodKey={selectedPeriod === "__all__" ? undefined : selectedPeriod}
        />
      )}

      {hasSegmentFacets && selectedSegmentFilterCount > 0 && visibleFacetComparisonRows.length > 0 && (
        <BacktestingComparisonTable
          title={selectedPeriod === "__all__" ? "Combinaciones del corte activo" : tr("Combinaciones del corte por período", "Cut combinations per period")}
          subtitle={tr("Muestra las combinaciones completas que sustentan el agregado seleccionado, sin duplicar valores en los filtros.", "Shows the complete combinations that support the selected aggregate, without duplicating values ​​in the filters.")}
          rows={visibleFacetComparisonRows}
          segmentColumns={segmentColumns}
          sort={sort}
          onSort={onSort}
          maxHeightClass="max-h-96"
        />
      )}

      {!hasSegmentFacets && hasSegmentCascade && visibleCascadeComparisonRows.length > 0 && (
        <BacktestingComparisonTable
          title={selectedPeriod === "__all__" ? "Cascada de segmentos" : tr("Cascada de segmentos por período", "Segment Cascade by Period")}
          subtitle={
            selectedSegmentRow
              ? tr("Muestra el corte agregado seleccionado y el siguiente nivel disponible dentro de esa población.", "Shows the selected aggregate cutoff and the next available level within that population.")
              : tr("Muestra el primer nivel de segmentos; al elegir uno, la tabla se acota al siguiente nivel.", "Shows the first level of segments; Choosing one narrows the table to the next level.")
          }
          rows={visibleCascadeComparisonRows}
          segmentColumns={segmentColumns}
          sort={sort}
          onSort={onSort}
          maxHeightClass="max-h-80"
        />
      )}

      {hasSegmentFacets && selectedSegmentFilterCount === 0 && visibleBreakdownComparisonRows.length > 0 && (
        <BacktestingComparisonTable
          title={selectedPeriod === "__all__" ? tr("Desagregación por segmento", "Disaggregation by segment") : tr("Desagregación por segmento y período", "Disaggregation by segment and period")}
          subtitle={
            selectedPeriod === "__all__"
              ? tr("Cada bloque muestra el desempeño marginal de una columna de segmento, sin mezclar combinaciones.", "Each block shows the marginal performance of a segment column, without mixing combinations.")
              : tr("Corte marginal para el período seleccionado.", "Marginal cut for the selected period.")
          }
          rows={visibleBreakdownComparisonRows}
          segmentColumns={segmentColumns}
          sort={sort}
          onSort={onSort}
          maxHeightClass="max-h-80"
        />
      )}

      {!hasSegmentCascade && !hasSegmentFacets && visibleSegmentComparisonRows.length > 0 ? (
        <BacktestingComparisonTable
          title={
            periodSegmentRows.length
              ? selectedPeriod === "__all__"
                ? selectedSegmentRow
                  ? tr(`Comparativo general y por período · ${selectedSegmentLabel}`, `General comparison and by period · ${selectedSegmentLabel}`)
                  : hasSegmentBreakdown
                    ? "Combinaciones completas"
                    : tr("Comparativo general, período y segmento", "General comparison, period and segment")
                : selectedSegmentRow
                  ? tr(`Comparativo por período · ${selectedSegmentLabel}`, `Comparison by period · ${selectedSegmentLabel}`)
                  : hasSegmentBreakdown
                    ? tr("Combinaciones completas por período", "Complete combinations per period")
                    : tr("Comparativo por período y segmento", "Comparison by period and segment")
              : "Comparativo por segmento"
          }
          subtitle={
            periodSegmentRows.length
              ? selectedPeriod === "__all__"
                ? hasSegmentBreakdown && selectedSegmentRow === null
                  ? tr("Cruce completo de todas las columnas de segmento, separado de la lectura marginal.", "Complete crossover of all segment columns, separate from the marginal reading.")
                  : tr("General resume todos los períodos; los demás cortes muestran el detalle temporal.", "General summarizes all periods; The other cuts show the temporal detail.")
                : tr("Detalle del período seleccionado por segmento.", "Detail of the selected period by segment.")
              : tr("General resume todos los períodos por segmento.", "General summarizes all periods by segment.")
          }
          rows={visibleSegmentComparisonRows}
          segmentColumns={segmentColumns}
          sort={sort}
          onSort={onSort}
          maxHeightClass="max-h-96"
        />
      ) : !hasSegmentCascade && !hasSegmentFacets && selectedSegmentRow === null && comparisonRows.length > 0 ? (
        <BacktestingComparisonTable
          title={tr("Comparativo por segmento", "Comparison by segment")}
          rows={comparisonRows}
          segmentColumns={segmentColumns}
          sort={sort}
          onSort={onSort}
          maxHeightClass="max-h-80"
        />
      ) : null}

      {!hasSegmentCascade && !hasSegmentFacets && selectedSegmentRow === null && !visibleSegmentComparisonRows.length && visiblePeriodRowsWithSummary.length > 0 && (
        <PreviewDataTable
          title={selectedPeriod === "__all__" ? tr("Métricas generales y por período", "General and period metrics") : tr("Métricas por período", "Metrics by period")}
          columns={backtestingTableColumns(visiblePeriodRowsWithSummary)}
          rows={visiblePeriodRowsWithSummary}
          sort={sort}
          onSort={onSort}
          maxHeightClass="max-h-80"
        />
      )}
        </div>
        {filterSidebar}
      </div>
    </div>
  );
}

function reportInteger(value: unknown): number {
  const number = numericMetric(value);
  return number === null ? 0 : Math.max(0, Math.round(number));
}

function reportPercent(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "0.00%";
  return `${(value * 100).toFixed(2)}%`;
}

function reportArrayRows(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? rowsFromList(value) : [];
}

function ReportMetricCard({
  label,
  value,
  hint,
  tone = "neutral",
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: "neutral" | "good" | "warn" | "bad" | "brand";
}) {
  const toneClass =
    tone === "good"
      ? "border-emerald-300 bg-emerald-50 dark:border-emerald-500/30 dark:bg-emerald-500/10"
      : tone === "warn"
        ? "border-amber-300 bg-amber-50 dark:border-amber-500/30 dark:bg-amber-500/10"
        : tone === "bad"
          ? "border-rose-300 bg-rose-50 dark:border-rose-500/30 dark:bg-rose-500/10"
          : tone === "brand"
            ? "border-brand-300 bg-brand-500/10"
            : "border-line bg-bg-hover/25";
  return (
    <div className={`rounded-xl border px-4 py-3 ${toneClass}`}>
      <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted">{label}</div>
      <div className="mt-2 font-mono text-2xl font-semibold text-ink-primary">{value}</div>
      {hint && <div className="mt-1 text-xs leading-5 text-ink-secondary">{hint}</div>}
    </div>
  );
}

function qualityPeriodLabel(row: Record<string, unknown>) {
  return previewCellValue(row.period ?? row.fecha ?? row.date ?? row.group) || "Base completa";
}

function QualityTrendChart({
  rows,
  metric,
  title,
  format = "number",
  tone = "brand",
}: {
  rows: Record<string, unknown>[];
  metric: string;
  title: string;
  format?: "number" | "percent" | "psi";
  tone?: "brand" | "warn" | "bad" | "good";
}) {
  const chartRows = rows
    .map((row) => ({ row, value: numericMetric(row[metric]) }))
    .filter((item): item is { row: Record<string, unknown>; value: number } => item.value !== null);
  const formatValue = (value: number) => {
    if (format === "percent") return reportPercent(value);
    if (format === "psi") return psiMetricValue(value);
    return Math.round(value).toLocaleString();
  };
  const strokeByTone = {
    brand: "#2563eb",
    warn: "#d97706",
    bad: "#dc2626",
    good: "#059669",
  };
  if (!chartRows.length) return null;
  const width = Math.max(420, chartRows.length * 84);
  const height = 210;
  const padding = { top: 28, right: 24, bottom: 58, left: 64 };
  const values = chartRows.map((item) => item.value);
  const max = Math.max(...values, format === "percent" ? 0.01 : 1);
  const min = Math.min(...values, 0);
  const span = Math.max(0.0001, max - min);
  const points = chartRows.map((item, index) => {
    const x = padding.left + (chartRows.length === 1 ? (width - padding.left - padding.right) / 2 : (index / Math.max(1, chartRows.length - 1)) * (width - padding.left - padding.right));
    const y = padding.top + (1 - (item.value - min) / span) * (height - padding.top - padding.bottom);
    return { ...item, x, y };
  });
  const linePath = points.map((point, index) => `${index === 0 ? "M" : "L"} ${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(" ");
  const areaPath = `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${height - padding.bottom} L ${points[0].x.toFixed(1)} ${height - padding.bottom} Z`;
  const ticks = [max, min + span / 2, min];
  const color = strokeByTone[tone];
  return (
    <div className="min-w-0 rounded-xl border border-line bg-bg-panel p-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-sm font-bold text-ink-primary">{title}</div>
          <div className="mt-0.5 text-xs text-ink-muted">
            <T es={"Último corte:"} en={"Last cut:"} /> <span className="font-mono font-semibold text-ink-secondary">{formatValue(points[points.length - 1].value)}</span>
          </div>
        </div>
        <span className="rounded-md border border-line bg-bg-input px-2 py-1 text-[10px] font-bold uppercase text-ink-muted">
          {metric.replace(/_/g, " ")}
        </span>
      </div>
      <div className="mt-3 overflow-x-auto">
        <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} className="max-w-none">
          <path d={areaPath} fill={color} opacity="0.1" />
          {ticks.map((tick) => {
            const y = padding.top + (1 - (tick - min) / span) * (height - padding.top - padding.bottom);
            return (
              <g key={tick}>
                <line x1={padding.left} x2={width - padding.right} y1={y} y2={y} stroke="#cbd5e1" strokeDasharray="4 7" opacity="0.6" />
                <text x={padding.left - 10} y={y + 4} textAnchor="end" className="fill-ink-muted text-[10px] font-bold">
                  {formatValue(tick)}
                </text>
              </g>
            );
          })}
          <path d={linePath} fill="none" stroke={color} strokeWidth={3.5} strokeLinecap="round" strokeLinejoin="round" />
          {points.map((point, index) => (
            <g key={`${qualityPeriodLabel(point.row)}-${index}`}>
              <circle cx={point.x} cy={point.y} r={4.5} fill={color} stroke="white" strokeWidth={2} />
              <text x={point.x} y={height - padding.bottom + 24} transform={`rotate(-28 ${point.x} ${height - padding.bottom + 24})`} textAnchor="end" className="fill-ink-muted text-[10px] font-bold">
                {qualityPeriodLabel(point.row)}
              </text>
            </g>
          ))}
        </svg>
      </div>
    </div>
  );
}

function QualityTrendSummaryTable({ rows }: { rows: Record<string, unknown>[] }) {
  const hasPsi = rows.some((row) => numericMetric(row.psi_max) !== null || previewCellValue(row.psi_worst_column));
  return (
    <div className="overflow-auto rounded-lg border border-line">
      <table className="min-w-full text-left text-xs">
        <thead className="bg-bg-hover/60 text-[10px] uppercase tracking-wider text-ink-muted">
          <tr>
            <th className="px-3 py-2"><T es={"Fecha"} en={"Date"} /></th>
            <th className="px-3 py-2"><T es={"Filas"} en={"Rows"} /></th>
            <th className="px-3 py-2"><T es={"Faltantes"} en={"Missing"} /></th>
            <th className="px-3 py-2"><T es={"% faltantes"} en={"% missing"} /></th>
            <th className="px-3 py-2"><T es={"Duplicados"} en={"Duplicates"} /></th>
            <th className="px-3 py-2"><T es={"% duplicados"} en={"% duplicates"} /></th>
            {hasPsi && <th className="px-3 py-2"><T es={"PSI máximo"} en={"maximum PSI"} /></th>}
            {hasPsi && <th className="px-3 py-2"><T es={"Mayor PSI"} en={"Higher PSI"} /></th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-line bg-bg-input/40">
          {rows.slice(0, 40).map((row, index) => (
            <tr key={`${qualityPeriodLabel(row)}-${index}`}>
              <td className="px-3 py-2 font-mono font-semibold text-ink-primary">{qualityPeriodLabel(row)}</td>
              <td className="px-3 py-2 text-ink-secondary">{reportInteger(row.rows).toLocaleString()}</td>
              <td className="px-3 py-2 text-ink-secondary">{reportInteger(row.missing_cells).toLocaleString()}</td>
              <td className="px-3 py-2 text-ink-secondary">{reportPercent(numericMetric(row.missing_pct) ?? 0)}</td>
              <td className="px-3 py-2 text-ink-secondary">{reportInteger(row.duplicate_rows).toLocaleString()}</td>
              <td className="px-3 py-2 text-ink-secondary">{reportPercent(numericMetric(row.duplicate_pct) ?? 0)}</td>
              {hasPsi && <td className="px-3 py-2 text-ink-secondary">{numericMetric(row.psi_max) === null ? "N/A" : psiMetricValue(row.psi_max)}</td>}
              {hasPsi && <td className="px-3 py-2 font-mono text-ink-secondary">{previewCellValue(row.psi_worst_column) || "N/A"}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function QualityColumnCard({ row, totalRows }: { row: Record<string, unknown>; totalRows: number }) {
  const column = previewCellValue(row.column) || "columna";
  const dtype = previewCellValue(row.dtype) || "Unknown";
  const missing = reportInteger(row.missing);
  const missingPct = numericMetric(row.missing_pct) ?? (totalRows ? missing / totalRows : 0);
  const unique = reportInteger(row.n_unique);
  const uniqueRatio = totalRows ? Math.min(1, unique / totalRows) : 0;
  const tone =
    missingPct >= 0.2
      ? "border-rose-300 bg-rose-50 dark:border-rose-500/30 dark:bg-rose-500/10"
      : missingPct > 0
        ? "border-amber-300 bg-amber-50 dark:border-amber-500/30 dark:bg-amber-500/10"
        : "border-line bg-bg-panel";
  return (
    <div className={`rounded-xl border p-3 ${tone}`}>
      <div className="flex min-w-0 items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="truncate font-mono text-sm font-semibold text-ink-primary" title={column}>
            {column}
          </div>
          <div className="mt-1 inline-flex rounded-md border border-line bg-bg-input px-2 py-0.5 font-mono text-[10px] font-semibold text-ink-muted">
            {dtype}
          </div>
        </div>
        <span className="rounded-md border border-line bg-bg-input px-2 py-1 font-mono text-xs font-semibold text-ink-secondary">
          {unique.toLocaleString()} <T es={"únicos"} en={"unique"} />
        </span>
      </div>
      <div className="mt-3 space-y-2">
        <div>
          <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-ink-secondary">
            <span><T es={"Faltantes"} en={"Missing"} /></span>
            <span className="font-mono">{missing.toLocaleString()} · {reportPercent(missingPct)}</span>
          </div>
          <div className="mt-1 h-2 overflow-hidden rounded-full bg-bg-input">
            <div className="h-full rounded-full bg-rose-400" style={{ width: metricProgressWidth(missingPct) }} />
          </div>
        </div>
        <div>
          <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-ink-secondary">
            <span><T es={"Cardinalidad"} en={"Cardinality"} /></span>
            <span className="font-mono">{reportPercent(uniqueRatio)}</span>
          </div>
          <div className="mt-1 h-2 overflow-hidden rounded-full bg-bg-input">
            <div className="h-full rounded-full bg-brand-500" style={{ width: metricProgressWidth(uniqueRatio) }} />
          </div>
        </div>
      </div>
    </div>
  );
}

function DataQualityReportPreview({ report }: { report: Record<string, unknown> }) {
  const tr = useTr();
  const summary = isPlainRecord(report.summary) ? report.summary : {};
  const profileRows = reportArrayRows(report.profile_columns);
  const missingRows = profileRows.length ? profileRows : reportArrayRows(report.missing_by_column);
  const rows = reportInteger(summary.rows);
  const columns = reportInteger(summary.columns) || profileRows.length;
  const missingCells = reportInteger(summary.missing_cells);
  const duplicateRows = reportInteger(summary.duplicate_rows);
  const totalCells = rows * columns;
  const missingRatio = totalCells ? missingCells / totalCells : 0;
  const duplicateRatio = rows ? duplicateRows / rows : 0;
  const summaryColumnsWithMissing = reportInteger(summary.columns_with_missing);
  const columnsWithMissing = missingRows.length
    ? missingRows.filter((row) => reportInteger(row.missing) > 0).length
    : summaryColumnsWithMissing;
  const worstMissing = [...missingRows].sort((a, b) => reportInteger(b.missing) - reportInteger(a.missing))[0];
  const qualityTrendRows = reportArrayRows(report.quality_trend);
  const psiReport = isPlainRecord(report.psi) ? report.psi : null;
  const psiSummary = psiReport && isPlainRecord(psiReport.summary) ? psiReport.summary : {};
  const psiNotApplicable = previewCellValue(psiSummary.mode) === "not_applicable_without_analysis_date";
  const maxPsi = numericMetric(psiSummary.max_psi);
  const psiAlertColumns = reportInteger(psiSummary.alert_columns);
  const showProfileColumns = profileRows.length > 0 && !psiReport;
  const clean = missingCells === 0 && duplicateRows === 0;
  return (
    <div className="space-y-4">
      <div className={
        "rounded-2xl border p-4 " +
        (clean
          ? "border-emerald-300 bg-emerald-50 dark:border-emerald-500/30 dark:bg-emerald-500/10"
          : "border-amber-300 bg-amber-50 dark:border-amber-500/30 dark:bg-amber-500/10")
      }>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="rounded-xl border border-current/20 bg-white/50 p-2 dark:bg-white/10">
              {clean ? <CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-200" /> : <AlertTriangle className="h-5 w-5 text-amber-700 dark:text-amber-200" />}
            </div>
            <div>
              <div className="text-sm font-bold text-ink-primary">
                {clean ? tr("Dataset sin alertas visibles", "Dataset without visible alerts") : tr("Perfil de calidad con puntos de revisión", "Quality profile with review points")}
              </div>
              <p className="mt-1 max-w-3xl text-xs leading-5 text-ink-secondary">
                {clean
                  ? tr("No se detectaron celdas faltantes ni filas duplicadas en este reporte.", "No missing cells or duplicate rows were detected in this report.")
                  : tr("Revisa las columnas con faltantes y las filas duplicadas antes de usar este dataset en nodos posteriores.", "Check for missing columns and duplicate rows before using this dataset in subsequent nodes.")}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 flex-col items-stretch gap-2 sm:items-end">
            <span className="rounded-lg border border-current/20 bg-white/50 px-3 py-1 text-xs font-bold text-ink-secondary dark:bg-white/10">
              <T es={"Calidad de datos"} en={"Data quality"} />
            </span>
            <button
              type="button"
              className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-brand-300 bg-white/60 px-3 text-xs font-black text-brand-700 shadow-sm transition hover:border-brand-500 hover:bg-brand-500 hover:text-white dark:border-brand-500/40 dark:bg-white/10 dark:text-brand-100"
              onClick={() => downloadEtlInsightHtmlReport(report, "quality")}
            >
              <Download className="h-4 w-4" />
              <T es={"Descargar HTML"} en={"Download HTML"} />
            </button>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
        <ReportMetricCard label={tr("Filas", "Rows")} value={rows.toLocaleString()} hint={`${columns.toLocaleString()} columnas analizadas`} tone="brand" />
        <ReportMetricCard label={tr("Faltantes", "Missing")} value={missingCells.toLocaleString()} hint={`${reportPercent(missingRatio)} de celdas`} tone={missingCells ? "warn" : "good"} />
        <ReportMetricCard label={tr("Columnas con nulos", "Columns with nulls")} value={`${columnsWithMissing}/${columns || profileRows.length}`} hint={worstMissing ? `Mayor: ${previewCellValue(worstMissing.column)}` : "Sin columnas críticas"} tone={columnsWithMissing ? "warn" : "good"} />
        <ReportMetricCard label={tr("Duplicados", "Duplicates")} value={duplicateRows.toLocaleString()} hint={`${reportPercent(duplicateRatio)} de filas`} tone={duplicateRows ? "bad" : "good"} />
      </div>

      {(qualityTrendRows.length > 0 || psiReport) && (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {qualityTrendRows.length > 0 && (
            <ReportMetricCard
              label={tr("Cortes analizados", "Cutoffs analyzed")}
              value={qualityTrendRows.length.toLocaleString()}
              hint={tr("Tendencia por fecha de análisis", "Trend by analysis date")}
              tone="brand"
            />
          )}
          {psiReport && (
            <>
              <ReportMetricCard
                label={tr("PSI máximo", "maximum PSI")}
                value={psiMetricValue(maxPsi)}
                hint={previewCellValue(psiSummary.worst_column) || "Variable más inestable"}
                tone={psiRisk(maxPsi) === "alert" ? "bad" : psiRisk(maxPsi) === "watch" ? "warn" : "good"}
              />
              <ReportMetricCard
                label={tr("Variables en alerta PSI", "Variables in PSI alert")}
                value={psiAlertColumns.toLocaleString()}
                hint="PSI >= 0.25"
                tone={psiAlertColumns ? "bad" : "good"}
              />
            </>
          )}
        </div>
      )}

      {qualityTrendRows.length > 0 && (
        <div className="rounded-xl border border-line bg-bg-panel p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-sm font-semibold text-ink-primary"><T es={"Resumen por fecha de análisis"} en={"Summary by analysis date"} /></div>
              <div className="mt-0.5 text-xs text-ink-muted">
                <T es={"Cada fila refleja las métricas calculadas para ese corte. Si no configuraste fecha, Dagflow resume la base completa."} en={"Each row reflects the metrics calculated for that slice. If you didn't set a date, Dagflow summarizes the entire database."} />
              </div>
            </div>
            <span className="rounded-lg border border-line bg-bg-hover/30 px-2.5 py-1 text-xs font-semibold text-ink-secondary">
              {qualityTrendRows.length} <T es={"corte(s)"} en={"courteous)"} />
            </span>
          </div>
          {qualityTrendRows.length > 1 && (
            <div className="mt-4 grid grid-cols-1 gap-3 xl:grid-cols-2">
              <QualityTrendChart rows={qualityTrendRows} metric="rows" title={tr("Volumen en el tiempo", "Volume over time")} tone="brand" />
              <QualityTrendChart rows={qualityTrendRows} metric="missing_pct" title={tr("Tasa de faltantes", "Missing rate")} format="percent" tone="warn" />
              <QualityTrendChart rows={qualityTrendRows} metric="duplicate_pct" title={tr("Tasa de duplicados", "Duplicate rate")} format="percent" tone="bad" />
              {qualityTrendRows.some((row) => numericMetric(row.psi_max) !== null) && (
                <QualityTrendChart rows={qualityTrendRows} metric="psi_max" title={tr("PSI máximo por corte", "Maximum PSI by cutoff")} format="psi" tone="bad" />
              )}
            </div>
          )}
          <div className="mt-4">
            <QualityTrendSummaryTable rows={qualityTrendRows} />
          </div>
        </div>
      )}

      {psiNotApplicable && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100">
          <div className="font-bold"><T es={"PSI omitido en este reporte"} en={"PSI omitted from this report"} /></div>
          <div className="mt-1 text-xs leading-5">
            <T es={"PSI necesita una fecha de análisis para comparar periodos. El resto de métricas se calculó sobre toda la base."} en={"PSI needs an analysis date to compare periods. The rest of the metrics were calculated on the entire basis."} />
          </div>
        </div>
      )}

      {psiReport && !psiNotApplicable && (
        <PsiReportPreview report={psiReport} />
      )}

      {showProfileColumns && (
        <div className="rounded-xl border border-line bg-bg-panel p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-sm font-semibold text-ink-primary"><T es={"Perfil visual por columna"} en={"Visual profile by column"} /></div>
              <div className="mt-0.5 text-xs text-ink-muted"><T es={"Faltantes y cardinalidad por variable, priorizado para lectura rápida."} en={"Missing and cardinality by variable, prioritized for quick reading."} /></div>
            </div>
            <span className="rounded-lg border border-line bg-bg-hover/30 px-2.5 py-1 text-xs font-semibold text-ink-secondary">
              {profileRows.length} <T es={"columnas"} en={"columns"} />
            </span>
          </div>
          <div className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-2">
            {profileRows
              .slice()
              .sort((a, b) => reportInteger(b.missing) - reportInteger(a.missing) || previewCellValue(a.column).localeCompare(previewCellValue(b.column)))
              .slice(0, 12)
              .map((row, index) => (
                <QualityColumnCard key={`${previewCellValue(row.column)}-${index}`} row={row} totalRows={rows} />
              ))}
          </div>
        </div>
      )}
    </div>
  );
}

function MissingValuesReportPreview({ report }: { report: Record<string, unknown> }) {
  const tr = useTr();
  const summary = isPlainRecord(report.summary) ? report.summary : {};
  const columnRows = reportArrayRows(report.columns);
  const rows = reportInteger(summary.rows);
  const columnsWithMissing = reportInteger(summary.columns_with_missing);
  const sorted = columnRows
    .slice()
    .sort((a, b) => reportInteger(b.missing) - reportInteger(a.missing) || previewCellValue(a.column).localeCompare(previewCellValue(b.column)));
  const maxMissing = sorted[0] ? reportInteger(sorted[0].missing) : 0;
  const maxMissingPct = sorted[0] ? numericMetric(sorted[0].missing_pct) ?? 0 : 0;
  return (
    <div className="space-y-4">
      <div className={
        "rounded-2xl border p-4 " +
        (columnsWithMissing
          ? "border-amber-300 bg-amber-50 dark:border-amber-500/30 dark:bg-amber-500/10"
          : "border-emerald-300 bg-emerald-50 dark:border-emerald-500/30 dark:bg-emerald-500/10")
      }>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="rounded-xl border border-current/20 bg-white/50 p-2 dark:bg-white/10">
              {columnsWithMissing ? <AlertTriangle className="h-5 w-5 text-amber-700 dark:text-amber-200" /> : <CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-200" />}
            </div>
            <div>
              <div className="text-sm font-bold text-ink-primary">
                {columnsWithMissing ? "Faltantes detectados" : tr("Sin faltantes visibles", "No visible missing")}
              </div>
              <p className="mt-1 max-w-3xl text-xs leading-5 text-ink-secondary">
                {columnsWithMissing
                  ? tr("Prioriza las columnas con mayor concentración de nulos antes de entrenar, puntuar o publicar este dataset.", "Prioritize columns with the highest concentration of nulls before training, scoring, or publishing this dataset.")
                  : tr("El reporte no encontró valores nulos en las columnas evaluadas.", "The report did not find null values ​​in the evaluated columns.")}
              </p>
            </div>
          </div>
          <button
            type="button"
            className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl border border-brand-300 bg-white/60 px-3 text-xs font-black text-brand-700 shadow-sm transition hover:border-brand-500 hover:bg-brand-500 hover:text-white dark:border-brand-500/40 dark:bg-white/10 dark:text-brand-100"
            onClick={() => downloadEtlInsightHtmlReport(report, "missing")}
          >
            <Download className="h-4 w-4" />
            <T es={"Descargar HTML"} en={"Download HTML"} />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <ReportMetricCard label={tr("Filas evaluadas", "Evaluated rows")} value={rows.toLocaleString()} hint="Base del cálculo de faltantes" tone="brand" />
        <ReportMetricCard label={tr("Columnas con faltantes", "Columns with missing")} value={`${columnsWithMissing}/${columnRows.length}`} hint={columnsWithMissing ? "Requieren limpieza o imputación" : "Sin faltantes detectados"} tone={columnsWithMissing ? "warn" : "good"} />
        <ReportMetricCard label={tr("Mayor concentración", "Greater concentration")} value={reportPercent(maxMissingPct)} hint={sorted[0] ? `${previewCellValue(sorted[0].column)} · ${maxMissing.toLocaleString()} nulos` : "Sin columnas críticas"} tone={maxMissing ? "bad" : "good"} />
      </div>

      <div className="rounded-xl border border-line bg-bg-panel p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-sm font-semibold text-ink-primary"><T es={"Mapa visual de faltantes"} en={"Visual map of missing items"} /></div>
            <div className="mt-0.5 text-xs text-ink-muted"><T es={"Las columnas más críticas aparecen primero."} en={"The most critical columns appear first."} /></div>
          </div>
          <span className="rounded-lg border border-line bg-bg-hover/30 px-2.5 py-1 text-xs font-semibold text-ink-secondary">
            {columnRows.length} <T es={"columnas"} en={"columns"} />
          </span>
        </div>
        {sorted.length === 0 ? (
          <div className="mt-4 rounded-lg border border-dashed border-line px-4 py-8 text-center text-sm text-ink-muted">
            <T es={"No hay columnas para mostrar."} en={"There are no columns to display."} />
          </div>
        ) : (
          <div className="mt-4 space-y-2">
            {sorted.slice(0, 18).map((row, index) => {
              const column = previewCellValue(row.column) || `columna ${index + 1}`;
              const missing = reportInteger(row.missing);
              const missingPct = numericMetric(row.missing_pct) ?? (rows ? missing / rows : 0);
              const tone = missingPct >= 0.2 ? "bg-rose-500" : missingPct > 0 ? "bg-amber-500" : "bg-emerald-500";
              return (
                <div key={`${column}-${index}`} className="grid grid-cols-[minmax(130px,0.8fr)_minmax(160px,1.4fr)_92px] items-center gap-3 rounded-lg border border-line bg-bg-hover/20 px-3 py-2">
                  <div className="min-w-0 truncate font-mono text-xs font-semibold text-ink-primary" title={column}>{column}</div>
                  <div className="h-2 overflow-hidden rounded-full bg-bg-input">
                    <div className={`h-full rounded-full ${tone}`} style={{ width: metricProgressWidth(missingPct) }} />
                  </div>
                  <div className="text-right font-mono text-xs text-ink-secondary">
                    {missing.toLocaleString()} · {reportPercent(missingPct)}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function DuplicateAnalysisReportPreview({ report }: { report: Record<string, unknown> }) {
  const tr = useTr();
  const summary = isPlainRecord(report.summary) ? report.summary : {};
  const rows = reportInteger(summary.rows);
  const duplicateRows = reportInteger(summary.duplicate_rows);
  const duplicateRatio = rows ? duplicateRows / rows : 0;
  const subset = Array.isArray(summary.subset) ? summary.subset.map((item) => previewCellValue(item)).filter(Boolean) : [];
  const tone = duplicateRows === 0 ? "good" : duplicateRatio >= 0.05 ? "bad" : "warn";
  const verdict =
    duplicateRows === 0
      ? "No se detectaron duplicados"
      : duplicateRatio >= 0.05
        ? "Duplicados relevantes detectados"
        : "Duplicados bajos, revisar criterio";
  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-line bg-bg-panel p-4">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="text-sm font-bold text-ink-primary"><T es={"Diagnóstico de duplicados"} en={"Duplicate diagnosis"} /></div>
            <div className="mt-0.5 text-xs text-ink-muted"><T es={"Volumen, proporción y criterio usado para marcar filas repetidas."} en={"Volume, proportion and criteria used to mark repeated rows."} /></div>
          </div>
          <button
            type="button"
            className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl border border-brand-300 bg-brand-500/10 px-3 text-xs font-black text-brand-700 shadow-sm transition hover:border-brand-500 hover:bg-brand-500 hover:text-white dark:border-brand-500/40 dark:text-brand-100"
            onClick={() => downloadEtlInsightHtmlReport(report, "duplicates")}
          >
            <Download className="h-4 w-4" />
            <T es={"Descargar HTML"} en={"Download HTML"} />
          </button>
        </div>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[260px_1fr]">
          <div className="flex flex-col items-center justify-center rounded-xl border border-line bg-bg-hover/20 p-4 text-center">
            <div className="relative h-40 w-40 rounded-full border-[14px] border-bg-input">
              <div
                className={
                  "absolute inset-[-14px] rounded-full border-[14px] " +
                  (tone === "good" ? "border-emerald-400" : tone === "bad" ? "border-rose-400" : "border-amber-400")
                }
                style={{ clipPath: `inset(${100 - Math.max(2, Math.min(100, duplicateRatio * 100))}% 0 0 0)` }}
              />
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <div className="font-mono text-3xl font-semibold text-ink-primary">{reportPercent(duplicateRatio)}</div>
                <div className="mt-1 text-[10px] font-bold uppercase tracking-wider text-ink-muted"><T es={"duplicado"} en={"duplicate"} /></div>
              </div>
            </div>
            <div className="mt-4 text-sm font-semibold text-ink-primary">{verdict}</div>
          </div>
          <div className="space-y-3">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <ReportMetricCard label={tr("Filas", "Rows")} value={rows.toLocaleString()} hint="Total analizado" tone="brand" />
              <ReportMetricCard label={tr("Duplicadas", "Duplicates")} value={duplicateRows.toLocaleString()} hint="Filas marcadas como duplicadas" tone={tone} />
              <ReportMetricCard label={tr("Llave usada", "Key used")} value={subset.length ? `${subset.length}` : "Fila completa"} hint={subset.length ? subset.slice(0, 3).join(", ") + (subset.length > 3 ? ` +${subset.length - 3}` : "") : "Sin subset custom"} tone="neutral" />
            </div>
            <div className="rounded-xl border border-line bg-bg-hover/20 p-3">
              <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted"><T es={"Criterio de duplicado"} en={"Duplicate criterion"} /></div>
              <div className="mt-2 flex flex-wrap gap-2">
                {subset.length ? (
                  subset.map((item) => (
                    <span key={item} className="rounded-full border border-brand-300/50 bg-brand-500/10 px-2.5 py-1 font-mono text-xs font-semibold text-brand-700 dark:text-brand-100">
                      {item}
                    </span>
                  ))
                ) : (
                  <span className="rounded-full border border-line bg-bg-input px-2.5 py-1 text-xs font-semibold text-ink-secondary">
                    <T es={"Toda la fila"} en={"the whole row"} />
                  </span>
                )}
              </div>
              <p className="mt-3 text-xs leading-5 text-ink-secondary">
                {duplicateRows === 0
                  ? tr("El criterio actual no encontró duplicados. Este resultado es apto para continuar, salvo que necesites una llave de negocio más estricta.", "The current criteria found no duplicates. This result is suitable to continue, unless you need a stricter business key.")
                  : tr("Si estos duplicados son inesperados, ajusta la llave o agrega un nodo Drop Duplicates antes de continuar el flujo.", "If these duplicates are unexpected, adjust the key or add a Drop Duplicates node before continuing the flow.")}
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

type PsiRisk = "stable" | "watch" | "alert";

function psiValue(row: Record<string, unknown>, key = "psi"): number {
  return Math.max(0, numericMetric(row[key]) ?? 0);
}

function psiMetricValue(value: unknown): string {
  const number = numericMetric(value);
  if (number === null) return "0.0000";
  if (number >= 10) return number.toFixed(2);
  if (number >= 1) return number.toFixed(3);
  return number.toFixed(4);
}

function psiRisk(value: unknown): PsiRisk {
  const number = numericMetric(value) ?? 0;
  if (number >= 0.25) return "alert";
  if (number >= 0.1) return "watch";
  return "stable";
}

function psiRiskLabel(risk: PsiRisk): string {
  if (risk === "alert") return "Alerta";
  if (risk === "watch") return "Revisar";
  return "Estable";
}

function psiRiskDescription(risk: PsiRisk): string {
  if (risk === "alert") return "Cambio fuerte de distribución. Prioriza estas variables antes de continuar.";
  if (risk === "watch") return "Movimiento moderado. Conviene revisar tendencia y negocio.";
  return "Distribución dentro del rango esperado.";
}

function psiRiskToneClass(risk: PsiRisk) {
  if (risk === "alert") return "border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-100";
  if (risk === "watch") return "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100";
  return "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-100";
}

function psiBarClass(risk: PsiRisk) {
  if (risk === "alert") return "bg-rose-500";
  if (risk === "watch") return "bg-amber-500";
  return "bg-emerald-500";
}

function psiPeriodLabel(value: unknown): string {
  return previewCellValue(value) || "Sin periodo";
}

type PsiTrendPoint = {
  period: string;
  reference: string;
  value: number;
};

type PsiColumnTrend = {
  column: string;
  latest: number;
  latestPeriod: string;
  peak: number;
  peakPeriod: string;
  average: number;
  points: PsiTrendPoint[];
};

function buildPsiColumnTrends(
  rows: Record<string, unknown>[],
  trendRows: Record<string, unknown>[],
  actualPeriod: string,
  expectedPeriod: string,
): PsiColumnTrend[] {
  const grouped = new Map<string, PsiTrendPoint[]>();

  if (trendRows.length) {
    trendRows.forEach((periodRow) => {
      const period = psiPeriodLabel(periodRow.period ?? periodRow.actual_period);
      const reference = psiPeriodLabel(periodRow.expected_period ?? periodRow.reference_period);
      reportArrayRows(periodRow.columns).forEach((columnRow) => {
        const column = previewCellValue(columnRow.column);
        if (!column) return;
        const points = grouped.get(column) ?? [];
        points.push({ period, reference, value: psiValue(columnRow) });
        grouped.set(column, points);
      });
    });
  } else {
    rows.forEach((row) => {
      const column = previewCellValue(row.column);
      if (!column) return;
      grouped.set(column, [{ period: actualPeriod, reference: expectedPeriod, value: psiValue(row) }]);
    });
  }

  return Array.from(grouped.entries())
    .map(([column, points]) => {
      const safePoints = points.length ? points : [{ period: actualPeriod, reference: expectedPeriod, value: 0 }];
      const latestPoint = safePoints[safePoints.length - 1];
      const peakPoint = safePoints.reduce((best, point) => (point.value > best.value ? point : best), safePoints[0]);
      const average = safePoints.reduce((total, point) => total + point.value, 0) / safePoints.length;
      return {
        column,
        latest: latestPoint.value,
        latestPeriod: latestPoint.period,
        peak: peakPoint.value,
        peakPeriod: peakPoint.period,
        average,
        points: safePoints,
      };
    })
    .sort((a, b) => b.peak - a.peak || b.latest - a.latest || a.column.localeCompare(b.column));
}

function psiHeatCellClass(risk: PsiRisk) {
  if (risk === "alert") return "border-rose-200 bg-rose-500 text-white shadow-sm shadow-rose-500/15";
  if (risk === "watch") return "border-amber-200 bg-amber-400 text-amber-950 shadow-sm shadow-amber-500/15";
  return "border-emerald-200 bg-emerald-500 text-white shadow-sm shadow-emerald-500/15";
}

function PsiSparkline({ points }: { points: PsiTrendPoint[] }) {
  const width = 112;
  const height = 34;
  const maxValue = Math.max(0.3, ...points.map((point) => point.value));
  const xFor = (index: number) => (points.length === 1 ? width / 2 : (index / (points.length - 1)) * (width - 8) + 4);
  const yFor = (value: number) => 4 + (1 - Math.min(1, value / maxValue)) * (height - 8);
  const path = points.map((point, index) => `${index === 0 ? "M" : "L"} ${xFor(index)} ${yFor(point.value)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="h-9 w-28" aria-hidden="true">
      <path d={path} fill="none" stroke="#2563eb" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      {points.map((point, index) => {
        const risk = psiRisk(point.value);
        const fill = risk === "alert" ? "#f43f5e" : risk === "watch" ? "#f59e0b" : "#10b981";
        return <circle key={`${point.period}-${index}`} cx={xFor(index)} cy={yFor(point.value)} r="3.5" fill={fill} stroke="white" strokeWidth="1.5" />;
      })}
    </svg>
  );
}

function PsiVariableTrendChart({ trend }: { trend: PsiColumnTrend | null }) {
  const tr = useTr();
  if (!trend || trend.points.length === 0) {
    return (
      <div className="flex min-h-[250px] items-center justify-center rounded-xl border border-dashed border-line bg-bg-hover/20 px-4 text-center text-sm text-ink-muted">
        <T es={"Ejecuta el PSI con columna de periodo para ver la evolución por variable."} en={"Run the PSI with period column to see the evolution by variable."} />
      </div>
    );
  }

  const points = trend.points;
  const width = 760;
  const height = 260;
  const padding = { top: 28, right: 34, bottom: 52, left: 76 };
  const plotWidth = width - padding.left - padding.right;
  const plotHeight = height - padding.top - padding.bottom;
  const maxValue = Math.max(0.3, trend.peak) * 1.1;
  const xFor = (index: number) =>
    padding.left + (points.length === 1 ? plotWidth / 2 : (index / (points.length - 1)) * plotWidth);
  const yFor = (value: number) => padding.top + (1 - Math.min(1, value / maxValue)) * plotHeight;
  const path = points.map((point, index) => `${index === 0 ? "M" : "L"} ${xFor(index)} ${yFor(point.value)}`).join(" ");
  const thresholdLines = [0.1, 0.25].filter((value) => value < maxValue);
  const showThresholdLabels = maxValue <= 2;
  const ticks = [0, maxValue].filter((value, index, list) => index === 0 || Math.abs(value - list[index - 1]) > 0.02);

  return (
    <div className="rounded-xl border border-line bg-bg-panel p-3">
      <svg viewBox={`0 0 ${width} ${height}`} className="h-72 w-full overflow-visible" role="img" aria-label={`Tendencia PSI de ${trend.column}`}>
        <rect x="0" y="0" width={width} height={height} rx="16" className="fill-bg-hover/20" />
        {thresholdLines.map((threshold) => {
          const y = yFor(threshold);
          const color = threshold >= 0.25 ? "#f43f5e" : "#f59e0b";
          return (
            <g key={`threshold-${threshold}`}>
              <line x1={padding.left} x2={width - padding.right} y1={y} y2={y} stroke={color} strokeDasharray="5 8" opacity="0.3" />
              {showThresholdLabels && (
                <text x={width - padding.right + 8} y={y + 4} className="fill-ink-muted text-[10px] font-bold">
                  {threshold >= 0.25 ? "alerta" : tr("revisar", "review")}
                </text>
              )}
            </g>
          );
        })}
        {ticks.map((tick) => {
          const y = yFor(tick);
          return (
            <g key={`tick-${tick}`}>
              <line x1={padding.left} x2={width - padding.right} y1={y} y2={y} stroke="#cbd5e1" strokeDasharray={tick === 0 ? "0" : "5 8"} opacity="0.55" />
              <text x={padding.left - 12} y={y + 4} textAnchor="end" className="fill-ink-muted text-[11px] font-bold">
                {psiMetricValue(tick)}
              </text>
            </g>
          );
        })}
        {points.length > 1 && <path d={path} fill="none" stroke="#2563eb" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />}
        {points.map((point, index) => {
          const x = xFor(index);
          const y = yFor(point.value);
          const risk = psiRisk(point.value);
          const fill = risk === "alert" ? "#f43f5e" : risk === "watch" ? "#f59e0b" : "#10b981";
          const valueLabelX = index === 0 ? x + 28 : index === points.length - 1 ? x - 10 : x;
          const valueLabelAnchor: "start" | "middle" | "end" = index === 0 ? "start" : index === points.length - 1 ? "end" : "middle";
          return (
            <g key={`${point.period}-${index}`}>
              <line x1={x} x2={x} y1={padding.top} y2={height - padding.bottom} stroke="#cbd5e1" strokeDasharray="2 10" opacity="0.6" />
              <circle cx={x} cy={y} r="8" fill={fill} stroke="white" strokeWidth="3" />
              <text x={valueLabelX} y={Math.max(18, y - 14)} textAnchor={valueLabelAnchor} className="fill-ink-primary text-[12px] font-black">
                {psiMetricValue(point.value)}
              </text>
              <text x={x} y={height - padding.bottom + 22} textAnchor="middle" className="fill-ink-secondary text-[11px] font-bold">
                {point.period}
              </text>
              <text x={x} y={height - padding.bottom + 38} textAnchor="middle" className="fill-ink-muted text-[10px] font-semibold">
                vs {point.reference}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function PsiHeatmap({
  trends,
  selectedColumn,
  onSelectColumn,
}: {
  trends: PsiColumnTrend[];
  selectedColumn: string;
  onSelectColumn: (column: string) => void;
}) {
  const periods = Array.from(new Set(trends.flatMap((trend) => trend.points.map((point) => point.period))));
  const visibleTrends = trends.slice(0, 14);
  const templateColumns = `minmax(180px, 1.4fr) repeat(${Math.max(1, periods.length)}, minmax(96px, 1fr))`;

  if (!visibleTrends.length || !periods.length) {
    return (
      <div className="flex min-h-[260px] items-center justify-center rounded-xl border border-dashed border-line bg-bg-hover/20 px-4 text-center text-sm text-ink-muted">
        <T es={"No hay periodos suficientes para construir el mapa de calor."} en={"There are not enough periods to build the heat map."} />
      </div>
    );
  }

  return (
    <div className="overflow-x-auto rounded-xl border border-line bg-bg-panel">
      <div className="min-w-[720px]">
        <div className="grid border-b border-line bg-bg-hover/30 text-[11px] font-black uppercase tracking-wider text-ink-muted" style={{ gridTemplateColumns: templateColumns }}>
          <div className="px-3 py-2"><T es="Variable" en="Variable" /></div>
          {periods.map((period) => (
            <div key={period} className="px-3 py-2 text-center">
              {period}
            </div>
          ))}
        </div>
        <div className="divide-y divide-line">
          {visibleTrends.map((trend) => {
            const selected = trend.column === selectedColumn;
            return (
              <button
                key={trend.column}
                type="button"
                className={`grid w-full items-center text-left transition ${
                  selected ? "bg-blue-50/80 ring-1 ring-inset ring-blue-300 dark:bg-blue-500/10 dark:ring-blue-500/30" : "hover:bg-bg-hover/50"
                }`}
                style={{ gridTemplateColumns: templateColumns }}
                onClick={() => onSelectColumn(trend.column)}
              >
                <div className="min-w-0 px-3 py-2">
                  <div className="truncate font-mono text-xs font-bold text-ink-primary" title={trend.column}>{trend.column}</div>
                  <div className="mt-0.5 text-[10px] font-semibold text-ink-muted">
                    <T es="pico" en="peak" /> {psiMetricValue(trend.peak)} · {psiRiskLabel(psiRisk(trend.latest))}
                  </div>
                </div>
                {periods.map((period) => {
                  const point = trend.points.find((item) => item.period === period);
                  const risk = psiRisk(point?.value ?? 0);
                  return (
                    <div key={`${trend.column}-${period}`} className="px-2 py-2">
                      {point ? (
                        <div className={`rounded-lg border px-2 py-2 text-center font-mono text-xs font-black ${psiHeatCellClass(risk)}`}>
                          {psiMetricValue(point.value)}
                        </div>
                      ) : (
                        <div className="rounded-lg border border-dashed border-line bg-bg-hover/20 px-2 py-2 text-center text-xs text-ink-muted">-</div>
                      )}
                    </div>
                  );
                })}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function PsiVariableCard({
  trend,
  selected,
  onSelect,
}: {
  trend: PsiColumnTrend;
  selected: boolean;
  onSelect: () => void;
}) {
  const risk = psiRisk(trend.latest);
  const previous = trend.points.length > 1 ? trend.points[trend.points.length - 2].value : null;
  const delta = previous === null ? null : trend.latest - previous;
  const deltaText = delta === null ? "sin histórico previo" : `${delta >= 0 ? "+" : ""}${psiMetricValue(delta)}`;
  return (
    <button
      type="button"
      className={`rounded-xl border p-3 text-left transition ${
        selected ? "border-blue-400 bg-blue-50 shadow-sm dark:border-blue-500/40 dark:bg-blue-500/10" : "border-line bg-bg-panel hover:border-blue-300 hover:bg-bg-hover/40"
      }`}
      onClick={onSelect}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="truncate font-mono text-sm font-bold text-ink-primary" title={trend.column}>{trend.column}</div>
          <div className="mt-1 text-xs text-ink-muted"><T es={"último"} en={"last"} /> {trend.latestPeriod} <T es={"· cambio"} en={"· change"} /> {deltaText}</div>
        </div>
        <span className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-bold ${psiRiskToneClass(risk)}`}>
          {psiRiskLabel(risk)}
        </span>
      </div>
      <div className="mt-3 flex items-center justify-between gap-3">
        <PsiSparkline points={trend.points} />
        <div className="text-right">
          <div className="font-mono text-lg font-black text-ink-primary">{psiMetricValue(trend.latest)}</div>
          <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted"><T es={"PSI actual"} en={"Current PSI"} /></div>
        </div>
      </div>
    </button>
  );
}

function PsiReportPreview({ report }: { report: Record<string, unknown> }) {
  const tr = useTr();
  const summary = isPlainRecord(report.summary) ? report.summary : {};
  const rows = reportArrayRows(report.columns).filter((row) => "psi" in row);
  const sortedRows = rows.slice().sort((a, b) => psiValue(b) - psiValue(a) || previewCellValue(a.column).localeCompare(previewCellValue(b.column)));
  const trendRows = reportArrayRows(report.period_trend);
  const maxPsi = numericMetric(summary.max_psi) ?? (sortedRows[0] ? psiValue(sortedRows[0]) : 0);
  const meanPsi = numericMetric(summary.mean_psi) ?? (rows.length ? rows.reduce((total, row) => total + psiValue(row), 0) / rows.length : 0);
  const alertColumns = reportInteger(summary.alert_columns) || rows.filter((row) => psiRisk(psiValue(row)) === "alert").length;
  const warningColumns = reportInteger(summary.warning_columns) || rows.filter((row) => psiRisk(psiValue(row)) === "watch").length;
  const stableColumns = Math.max(0, rows.length - alertColumns - warningColumns);
  const risk = psiRisk(maxPsi);
  const worstColumn = previewCellValue(summary.worst_column) || previewCellValue(sortedRows[0]?.column) || "Sin columna";
  const expectedPeriod = psiPeriodLabel(summary.expected_period ?? summary.reference_period);
  const actualPeriod = psiPeriodLabel(summary.actual_period);
  const hasPeriods = Boolean(previewCellValue(summary.actual_period) || trendRows.length);
  const columnTrends = useMemo(
    () => buildPsiColumnTrends(rows, trendRows, actualPeriod, expectedPeriod),
    [actualPeriod, expectedPeriod, rows, trendRows],
  );
  const primaryColumn = columnTrends[0]?.column || worstColumn;
  const [selectedColumn, setSelectedColumn] = useState(primaryColumn);
  useEffect(() => {
    setSelectedColumn(primaryColumn);
  }, [primaryColumn]);
  const focusedTrend = columnTrends.find((trend) => trend.column === selectedColumn) ?? columnTrends[0] ?? null;
  const focusedRisk = psiRisk(focusedTrend?.latest ?? maxPsi);
  const previousFocused = focusedTrend && focusedTrend.points.length > 1 ? focusedTrend.points[focusedTrend.points.length - 2].value : null;
  const focusedDelta = focusedTrend && previousFocused !== null ? focusedTrend.latest - previousFocused : null;

  return (
    <div className="space-y-4">
      <div className={`rounded-2xl border p-4 ${psiRiskToneClass(risk)}`}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="rounded-xl border border-current/20 bg-white/60 p-2 dark:bg-white/10">
              {risk === "stable" ? <CheckCircle2 className="h-5 w-5" /> : <AlertTriangle className="h-5 w-5" />}
            </div>
            <div>
              <div className="text-sm font-black text-ink-primary">
                {risk === "alert" ? "Deriva fuerte detectada" : risk === "watch" ? tr("Deriva moderada en observación", "Moderate drift under observation") : tr("Distribución estable", "Stable distribution")}
              </div>
              <p className="mt-1 max-w-3xl text-xs leading-5 text-ink-secondary">
                {risk === "alert"
                  ? tr(`La variable ${worstColumn} supera el umbral de alerta. Revisa cambios de población, definición o fuente antes de usar este resultado.`, `The variable ${worstColumn} exceeds the alert threshold. Review population, definition, or source changes before using this result.`)
                  : risk === "watch"
                    ? tr(`La variable ${worstColumn} muestra movimiento moderado. Conviene mirar la tendencia y confirmar si es esperado por negocio.`, `The ${worstColumn} variable shows moderate movement. It is advisable to look at the trend and confirm if it is expected by business.`)
                    : tr("No hay variables por encima de los umbrales principales de PSI en esta comparación.", "There are no variables above the main PSI thresholds in this comparison.")}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 flex-col items-stretch gap-2">
            <div className="rounded-xl border border-current/20 bg-white/60 px-4 py-3 text-right dark:bg-white/10">
              <div className="text-[10px] font-black uppercase tracking-wider text-ink-muted"><T es={"PSI máximo"} en={"maximum PSI"} /></div>
              <div className="mt-1 font-mono text-3xl font-black text-ink-primary">{psiMetricValue(maxPsi)}</div>
              <div className="mt-1 text-xs font-semibold text-ink-secondary">{worstColumn}</div>
            </div>
            <button
              type="button"
              className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-blue-300 bg-blue-50 px-3 text-xs font-black text-blue-700 shadow-sm transition hover:border-blue-500 hover:bg-blue-600 hover:text-white dark:border-blue-500/40 dark:bg-blue-500/10 dark:text-blue-200"
              onClick={() => downloadPsiHtmlReport(report)}
            >
              <Download className="h-4 w-4" />
              <T es={"Descargar HTML"} en={"Download HTML"} />
            </button>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
        <ReportMetricCard label={tr("Variables", "Variables")} value={rows.length.toLocaleString()} hint="Columnas evaluadas" tone="brand" />
        <ReportMetricCard label={tr("En alerta", "Alert")} value={alertColumns.toLocaleString()} hint="PSI >= 0.25" tone={alertColumns ? "bad" : "good"} />
        <ReportMetricCard label={tr("Por revisar", "Needs review")} value={warningColumns.toLocaleString()} hint="0.10 <= PSI < 0.25" tone={warningColumns ? "warn" : "good"} />
        <ReportMetricCard label={tr("PSI promedio", "Average PSI")} value={psiMetricValue(meanPsi)} hint={hasPeriods ? `${expectedPeriod} → ${actualPeriod}` : "Comparación de datasets"} tone={psiRisk(meanPsi) === "alert" ? "bad" : psiRisk(meanPsi) === "watch" ? "warn" : "good"} />
      </div>

      <div className="rounded-xl border border-line bg-bg-panel p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-sm font-bold text-ink-primary"><T es={"Diagnóstico por variable"} en={"Diagnosis by variable"} /></div>
            <div className="mt-0.5 text-xs text-ink-muted"><T es={"Elige una variable y revisa cómo cambia su PSI periodo a periodo."} en={"Choose a variable and check how its PSI changes period by period."} /></div>
          </div>
          <div className="flex flex-wrap gap-2 text-[11px] font-bold">
            <span className="rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-100"><T es={"Bueno < 0,10"} en={"Good < 0.10"} /></span>
            <span className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100"><T es={"Revisar 0.10-0.25"} en={"Review 0.10-0.25"} /></span>
            <span className="rounded-full border border-rose-300 bg-rose-50 px-2.5 py-1 text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-100"><T es={"Alerta &gt;= 0.25"} en={"Alert >= 0.25"} /></span>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-[320px_1fr]">
          <div className="space-y-3">
            <label className="block">
              <span className="text-[10px] font-black uppercase tracking-wider text-ink-muted"><T es={"Variable en foco"} en={"Variable in focus"} /></span>
              <select
                className="mt-1 w-full rounded-lg border border-line bg-bg-input px-3 py-2 text-sm font-semibold text-ink-primary outline-none transition focus:border-blue-400 focus:ring-2 focus:ring-blue-500/20"
                value={focusedTrend?.column ?? ""}
                onChange={(event) => setSelectedColumn(event.target.value)}
              >
                {columnTrends.map((trend) => (
                  <option key={trend.column} value={trend.column}>
                    {trend.column}
                  </option>
                ))}
              </select>
            </label>
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-xl border border-line bg-bg-hover/20 p-3">
                <div className="text-[10px] font-black uppercase tracking-wider text-ink-muted"><T es={"Estado"} en={"Status"} /></div>
                <div className={`mt-2 inline-flex rounded-full border px-2.5 py-1 text-xs font-bold ${psiRiskToneClass(focusedRisk)}`}>
                  {psiRiskLabel(focusedRisk)}
                </div>
              </div>
              <div className="rounded-xl border border-line bg-bg-hover/20 p-3">
                <div className="text-[10px] font-black uppercase tracking-wider text-ink-muted"><T es={"PSI actual"} en={"Current PSI"} /></div>
                <div className="mt-1 font-mono text-xl font-black text-ink-primary">{psiMetricValue(focusedTrend?.latest ?? 0)}</div>
              </div>
              <div className="rounded-xl border border-line bg-bg-hover/20 p-3">
                <div className="text-[10px] font-black uppercase tracking-wider text-ink-muted"><T es={"pico"} en={"beak"} /></div>
                <div className="mt-1 font-mono text-xl font-black text-ink-primary">{psiMetricValue(focusedTrend?.peak ?? 0)}</div>
                <div className="mt-0.5 truncate text-xs text-ink-muted">{focusedTrend?.peakPeriod ?? "N/A"}</div>
              </div>
              <div className="rounded-xl border border-line bg-bg-hover/20 p-3">
                <div className="text-[10px] font-black uppercase tracking-wider text-ink-muted"><T es={"Cambio"} en={"Change"} /></div>
                <div className="mt-1 font-mono text-xl font-black text-ink-primary">
                  {focusedDelta === null ? "N/A" : `${focusedDelta >= 0 ? "+" : ""}${psiMetricValue(focusedDelta)}`}
                </div>
                <div className="mt-0.5 text-xs text-ink-muted"><T es={"vs periodo previo"} en={"vs previous period"} /></div>
              </div>
            </div>
          </div>

          <div className="min-w-0">
            <PsiVariableTrendChart trend={focusedTrend} />
          </div>
        </div>
      </div>

      <div className="rounded-xl border border-line bg-bg-panel p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-sm font-bold text-ink-primary"><T es={"Mapa de calor variable-periodo"} en={"Variable-period heat map"} /></div>
            <div className="mt-0.5 text-xs text-ink-muted"><T es={"Cada celda muestra el PSI de la variable en ese corte; al seleccionar una fila cambia la tendencia superior."} en={"Each cell shows the PSI of the variable in that slice; Selecting a row changes the top trend."} /></div>
          </div>
          <span className="rounded-lg border border-line bg-bg-hover/30 px-2.5 py-1 text-xs font-semibold text-ink-secondary">
            {columnTrends.length} <T es="variables" en="variables" /> · {trendRows.length || 1} <T es="cortes" en="cutoffs" />
          </span>
        </div>
        <div className="mt-4">
          <PsiHeatmap trends={columnTrends} selectedColumn={focusedTrend?.column ?? ""} onSelectColumn={setSelectedColumn} />
        </div>
      </div>

      <div className="rounded-xl border border-line bg-bg-panel p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-sm font-bold text-ink-primary"><T es={"Variables prioritarias"} en={"Priority variables"} /></div>
            <div className="mt-0.5 text-xs text-ink-muted"><T es={"Ranking con mini-tendencia y cambio frente al periodo anterior."} en={"Ranking with mini-trend and change compared to the previous period."} /></div>
          </div>
          <span className="rounded-lg border border-line bg-bg-hover/30 px-2.5 py-1 text-xs font-semibold text-ink-secondary">
            {columnTrends.length} <T es="variables" en="variables" />
          </span>
        </div>
        {columnTrends.length === 0 ? (
          <div className="mt-4 rounded-lg border border-dashed border-line px-4 py-8 text-center text-sm text-ink-muted">
            <T es={"El reporte no contiene variables PSI para mostrar."} en={"The report does not contain PSI variables to display."} />
          </div>
        ) : (
          <div className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-2">
            {columnTrends.slice(0, 12).map((trend) => (
              <PsiVariableCard
                key={trend.column}
                trend={trend}
                selected={trend.column === focusedTrend?.column}
                onSelect={() => setSelectedColumn(trend.column)}
              />
            ))}
          </div>
        )}
      </div>

      <div className="rounded-xl border border-line bg-bg-panel p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-sm font-bold text-ink-primary"><T es={"Semáforo actual"} en={"Current traffic light"} /></div>
            <div className="mt-0.5 text-xs text-ink-muted"><T es={"Estado de las variables en la comparación más reciente."} en={"Status of the variables in the most recent comparison."} /></div>
          </div>
          <div className="rounded-lg border border-line bg-bg-hover/30 px-2.5 py-1 text-xs font-semibold text-ink-secondary">
            {expectedPeriod} → {actualPeriod}
          </div>
        </div>
        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3">
          {[
            { label: "Estables", count: stableColumns, risk: "stable" as PsiRisk },
            { label: tr("Por revisar", "To review"), count: warningColumns, risk: "watch" as PsiRisk },
            { label: "En alerta", count: alertColumns, risk: "alert" as PsiRisk },
          ].map((item) => (
            <div key={item.label} className="rounded-xl border border-line bg-bg-hover/20 p-3">
              <div className="flex items-center justify-between gap-3">
                <div className="text-sm font-bold text-ink-primary">{item.label}</div>
                <div className="font-mono text-sm font-black text-ink-primary">{item.count}/{rows.length || item.count}</div>
              </div>
              <div className="mt-3 h-3 overflow-hidden rounded-full bg-bg-input">
                <div
                  className={`h-full rounded-full ${psiBarClass(item.risk)}`}
                  style={{ width: `${rows.length ? Math.max(2, (item.count / rows.length) * 100) : 0}%` }}
                />
              </div>
              <div className="mt-2 text-xs text-ink-muted">{psiRiskDescription(item.risk)}</div>
            </div>
          ))}
        </div>
      </div>

      {trendRows.length > 1 && (
        <div className="rounded-xl border border-line bg-bg-panel p-4">
          <div className="text-sm font-bold text-ink-primary"><T es={"Periodos con mayor deriva"} en={"Periods with greater drift"} /></div>
          <div className="mt-0.5 text-xs text-ink-muted"><T es={"Resumen de los cortes que concentran más variables en alerta."} en={"Summary of the cuts that concentrate the most variables on alert."} /></div>
          <div className="mt-4 grid grid-cols-1 gap-2 lg:grid-cols-3">
            {trendRows
              .slice()
              .sort((a, b) => psiValue(b, "max_psi") - psiValue(a, "max_psi"))
              .slice(0, 6)
              .map((row, index) => {
                const value = psiValue(row, "max_psi");
                const rowRisk = psiRisk(value);
                const period = psiPeriodLabel(row.period);
                const reference = psiPeriodLabel(row.expected_period);
                return (
                  <div key={`${period}-${index}`} className="rounded-xl border border-line bg-bg-hover/20 p-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="truncate font-mono text-sm font-bold text-ink-primary">{period}</div>
                        <div className="mt-0.5 text-xs text-ink-muted"><T es="contra" en="vs" /> {reference}</div>
                      </div>
                      <span className={`rounded-full border px-2.5 py-1 text-[11px] font-bold ${psiRiskToneClass(rowRisk)}`}>
                        {psiMetricValue(value)}
                      </span>
                    </div>
                    <div className="mt-3 text-xs text-ink-muted">
                      <T es={"Mayor movimiento:"} en={"Greater movement:"} /> <span className="font-mono font-semibold text-ink-secondary">{previewCellValue(row.worst_column) || "N/A"}</span>
                    </div>
                    <div className="mt-2 text-xs font-semibold text-ink-secondary">
                      {reportInteger(row.alert_columns)} <T es={"variables en alerta ·"} en={"variables on alert ·"} /> {reportInteger(row.warning_columns)} <T es={"por revisar"} en={"to review"} />
                    </div>
                  </div>
                );
              })}
          </div>
        </div>
      )}
    </div>
  );
}

type SpecializedReportKind = "quality" | "missing" | "duplicates" | "psi" | null;

function specializedEtlReportKind(report: Record<string, unknown>): SpecializedReportKind {
  const summary = isPlainRecord(report.summary) ? report.summary : {};
  const reportName = previewCellValue(summary.report).toLowerCase();
  const mode = previewCellValue(summary.mode).toLowerCase();
  if (reportName === "data_quality_profile" || Array.isArray(report.profile_columns)) {
    return "quality";
  }
  if (
    reportName === "psi" ||
    reportName === "population_stability_index" ||
    mode.includes("single_dataset_period") ||
    mode.includes("legacy_two_datasets") ||
    (Array.isArray(report.columns) && reportArrayRows(report.columns).some((row) => "psi" in row) && "max_psi" in summary)
  ) {
    return "psi";
  }
  if (reportName === "missing_values" || (Array.isArray(report.columns) && "columns_with_missing" in summary)) {
    return "missing";
  }
  if (reportName === "duplicate_analysis" || "duplicate_rows" in summary) {
    return "duplicates";
  }
  return null;
}

function SpecializedEtlReportPreview({ report }: { report: Record<string, unknown> }) {
  const kind = specializedEtlReportKind(report);
  if (kind === "quality") return <DataQualityReportPreview report={report} />;
  if (kind === "missing") return <MissingValuesReportPreview report={report} />;
  if (kind === "duplicates") return <DuplicateAnalysisReportPreview report={report} />;
  if (kind === "psi") return <PsiReportPreview report={report} />;
  return null;
}

export function hasSpecializedEtlReportPreview(report: unknown): boolean {
  if (!isPlainRecord(report)) return false;
  return report.kind === "data_quality_lz" || isBacktestingReport(report) || specializedEtlReportKind(report) !== null;
}

export function EtlReportPreview({
  report,
  sort,
  onSort,
  reportName = "",
  onInspectQualityResults,
}: {
  report: unknown;
  sort: PreviewSort;
  onSort: (next: PreviewSort) => void;
  reportName?: string;
  onInspectQualityResults?: (filters: PreviewColumnFilters) => void;
}) {
  if (!isPlainRecord(report)) return null;
  if (report.kind === "data_quality_lz") return <QualityLzReportPreview report={report as QualityLzReport} onInspect={onInspectQualityResults} />;
  if (isBacktestingReport(report)) {
    return (
      <ModelBacktestingReportPreview
        report={report}
        sort={sort}
        onSort={onSort}
        initialReportName={reportName}
      />
    );
  }
  if (specializedEtlReportKind(report)) {
    return <SpecializedEtlReportPreview report={report} />;
  }
  const summary = isPlainRecord(report.summary) ? report.summary : null;
  const confusion = isPlainRecord(report.confusion_matrix) ? report.confusion_matrix : null;
  const sections = reportSections(report);
  if (!summary && !confusion && sections.length === 0) return null;
  return (
    <div className="space-y-4">
      {summary && (
        <div className="rounded-lg border border-line bg-bg-panel p-3">
          <div className="text-sm font-semibold text-ink-primary"><T es={"Resumen del reporte"} en={"Report summary"} /></div>
          <div className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-4">
            {Object.entries(summary).map(([key, value]) => (
              <div key={key} className="rounded-lg border border-line bg-bg-hover/30 px-3 py-2">
                <div className="truncate text-[10px] font-bold uppercase tracking-wider text-ink-muted">{key.replace(/_/g, " ")}</div>
                <div className="mt-1 truncate font-mono text-sm font-semibold text-ink-primary">
                  {metricValue(key, value)}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {confusion && (
        <div className="rounded-lg border border-line bg-bg-panel p-3">
          <div className="text-sm font-semibold text-ink-primary"><T es={"Matriz de confusión"} en={"confusion matrix"} /></div>
          <div className="mt-3 grid grid-cols-2 gap-2 md:max-w-md">
            {["tp", "fp", "tn", "fn"].map((key) => (
              <div key={key} className="rounded-lg border border-line bg-bg-hover/30 px-3 py-2">
                <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted">{key}</div>
                <div className="mt-1 font-mono text-lg font-semibold text-ink-primary">{metricValue(key, confusion[key])}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {sections.map((section) => (
        <PreviewDataTable
          key={section.key}
          title={section.title}
          columns={columnsFromRows(section.rows)}
          rows={section.rows}
          sort={sort}
          onSort={onSort}
          maxHeightClass="max-h-80"
        />
      ))}
    </div>
  );
}
