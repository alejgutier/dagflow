import { T, useTr } from "../../../../lib/i18n";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  BarChart3,
  CalendarDays,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Columns2,
  Copy,
  Download,
  Eye,
  FileCode2,
  GitBranch,
  Hash,
  ListChecks,
  ListTree,
  Loader2,
  Maximize2,
  Minimize2,
  Play,
  Plus,
  RefreshCw,
  Route,
  Search,
  ShieldAlert,
  ShieldCheck,
  Square,
  Star,
  Table2,
  Terminal,
  X,
} from "lucide-react";

import { useLanguage } from "../../../../lib/i18n";
import { IntegrationConnectionsApi } from "../../../../lib/api";
import { formatDate } from "../../../../lib/format";
import type {
  ExecutionLog,
  ExecutionStatus,
  EtlPreview,
  EtlRuntimeState,
  QueryLzExplainResult,
  QueryLzPartitionColumn,
  QueryLzPracticeIssue,
  QueryLzTableColumn,
} from "../../../../lib/types";
import { SqlCodeEditor } from "./CodeEditors";
import { PreviewDataTable } from "./PreviewDataTable";
import type { PreviewColumnFilters, PreviewSort } from "../previewTable";

export type QueryLzWorkspaceTab = "editor" | "history" | "output";
export type QueryLzHistoryEntry = NonNullable<EtlRuntimeState["nodes"][number]["history"]>[number];
export interface QueryLzOutputLoadRequest {
  offset?: number;
  limit?: number;
  columnOffset?: number;
  columnLimit?: number;
  filters?: PreviewColumnFilters;
  globalFilter?: string;
  sort?: PreviewSort;
}

const QUERY_LZ_OUTPUT_PAGE_SIZE = 250;
const QUERY_LZ_OUTPUT_COLUMN_PAGE_SIZE = 40;

function queryLzErrorMessage(err: any, fallback: string): string {
  return err?.response?.data?.detail ?? err?.message ?? fallback;
}

const QUERY_LZ_RULES: Array<Omit<QueryLzPracticeIssue, "severity" | "count" | "statement" | "detail">> = [
  {
    code: "LIMIT_SELECT_ALL",
    limit: 0,
    title: "SELECT * en consulta",
    reason: "SELECT * fuerza lectura de columnas innecesarias y vuelve menos predecible el costo del plan.",
    recommendation: "Selecciona solo columnas necesarias y filtra lo más temprano posible.",
  },
  {
    code: "LIMIT_SELECT_IN",
    limit: 0,
    title: "SELECT dentro de IN()",
    reason: "Las subconsultas dentro de IN pueden generar planes pesados y menos predecibles.",
    recommendation: "Prefiere JOIN contra una tabla/CTE filtrada o EXISTS cuando aplique.",
  },
  {
    code: "LIMIT_INSERTS",
    limit: 0,
    title: "INSERT VALUES con SELECT",
    reason: "Combinar VALUES y SELECT en INSERT dificulta optimización y revisión.",
    recommendation: "Separa cargas literales y cargas derivadas.",
  },
  {
    code: "LIMIT_JOINS",
    limit: 5,
    title: "JOIN por consulta",
    reason: "Demasiados JOIN elevan cardinalidad intermedia y costo de shuffle.",
    recommendation: "Reduce llaves antes de unir o materializa pasos intermedios.",
  },
  {
    code: "LIMIT_UNIONS",
    limit: 5,
    title: "UNION por consulta",
    reason: "Muchos UNION hacen crecer el plan y complican pruning.",
    recommendation: "Consolida fuentes o usa tablas staging.",
  },
  {
    code: "LIMIT_WITH",
    limit: 5,
    title: "WITH por consulta",
    reason: "Demasiados CTE vuelven el plan opaco y pueden repetirse.",
    recommendation: "Materializa CTE pesados o agrupa transformaciones relacionadas.",
  },
  {
    code: "LIMIT_CASE",
    limit: 50,
    title: "CASE por consulta",
    reason: "Muchos CASE aumentan CPU y complejidad de mantenimiento.",
    recommendation: "Mueve reglas masivas a tablas de referencia.",
  },
  {
    code: "LIMIT_WHEN",
    limit: 20,
    title: "WHEN por cada CASE",
    reason: "CASE con demasiados WHEN suele esconder reglas de negocio no gobernadas.",
    recommendation: "Usa tabla de mapeo o divide la regla.",
  },
];

export interface QueryLzStatementRange {
  index: number;
  statement: string;
  start: number;
  end: number;
}

export function splitSqlStatementsWithRanges(sql: string): QueryLzStatementRange[] {
  const statements: QueryLzStatementRange[] = [];
  let segmentStart = 0;
  let mode: "normal" | "single" | "double" | "backtick" | "line-comment" | "block-comment" = "normal";

  const pushSegment = (rawStart: number, rawEnd: number) => {
    let start = rawStart;
    let end = rawEnd;
    while (start < end && /\s/.test(sql[start])) start += 1;
    while (end > start && /\s/.test(sql[end - 1])) end -= 1;
    if (start >= end) return;
    statements.push({
      index: statements.length + 1,
      statement: sql.slice(start, end),
      start,
      end,
    });
  };

  for (let index = 0; index < sql.length; index += 1) {
    const char = sql[index];
    const next = sql[index + 1];

    if (mode === "line-comment") {
      if (char === "\n") mode = "normal";
      continue;
    }
    if (mode === "block-comment") {
      if (char === "*" && next === "/") {
        mode = "normal";
        index += 1;
      }
      continue;
    }
    if (mode === "single") {
      if (char === "'" && next === "'") {
        index += 1;
      } else if (char === "'") {
        mode = "normal";
      }
      continue;
    }
    if (mode === "double") {
      if (char === '"' && next === '"') {
        index += 1;
      } else if (char === '"') {
        mode = "normal";
      }
      continue;
    }
    if (mode === "backtick") {
      if (char === "`" && next === "`") {
        index += 1;
      } else if (char === "`") {
        mode = "normal";
      }
      continue;
    }

    if (char === "-" && next === "-") {
      mode = "line-comment";
      index += 1;
      continue;
    }
    if (char === "/" && next === "*") {
      mode = "block-comment";
      index += 1;
      continue;
    }
    if (char === "'") {
      mode = "single";
      continue;
    }
    if (char === '"') {
      mode = "double";
      continue;
    }
    if (char === "`") {
      mode = "backtick";
      continue;
    }
    if (char === ";") {
      pushSegment(segmentStart, index);
      segmentStart = index + 1;
    }
  }

  pushSegment(segmentStart, sql.length);
  return statements;
}

function splitSqlStatementsForAnalysis(sql: string): string[] {
  return splitSqlStatementsWithRanges(sql).map((item) => item.statement);
}

export function activeQueryLzStatement(sql: string, cursor: number): QueryLzStatementRange | null {
  const statements = splitSqlStatementsWithRanges(sql);
  if (!statements.length) return null;
  const boundedCursor = Math.max(0, Math.min(cursor, sql.length));
  const containing = statements.find((item) => boundedCursor >= item.start && boundedCursor <= item.end);
  if (containing) return containing;
  const previous = [...statements].reverse().find((item) => item.end <= boundedCursor);
  const next = statements.find((item) => item.start >= boundedCursor);
  if (previous && next) {
    return boundedCursor - previous.end <= next.start - boundedCursor ? previous : next;
  }
  return previous ?? next ?? statements[0];
}

function queryLzLineNumberAt(sql: string, offset: number): number {
  const boundedOffset = Math.max(0, Math.min(offset, sql.length));
  return sql.slice(0, boundedOffset).split("\n").length;
}

function queryLzStatementLineRange(
  sql: string,
  statement: QueryLzStatementRange | null,
): { start: number; end: number } | null {
  if (!statement) return null;
  return {
    start: queryLzLineNumberAt(sql, statement.start),
    end: queryLzLineNumberAt(sql, Math.max(statement.start, statement.end - 1)),
  };
}

function stripSqlForAnalysis(sql: string): string {
  return sql
    .replace(/--.*$/gm, " ")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/'(?:''|[^'])*'/g, "''")
    .replace(/"(?:""|[^"])*"/g, '""')
    .replace(/`(?:``|[^`])*`/g, "``");
}

const SQL_ANALYSIS_TOKEN_RE = /[A-Za-z_][\w$]*|\d+(?:\.\d+)?|<>|!=|<=|>=|==|[().,*;=<>+\-/]/gi;
const SQL_ANALYSIS_CLAUSE_BOUNDARIES = new Set([
  "where",
  "group",
  "order",
  "having",
  "limit",
  "qualify",
  "distribute",
  "sort",
  "cluster",
  "window",
  "union",
  "except",
  "intersect",
]);
const SQL_ANALYSIS_JOIN_TYPES = new Set(["inner", "left", "right", "full", "outer", "cross", "semi", "anti", "straight_join"]);

function sqlAnalysisTokens(statement: string): string[] {
  return stripSqlForAnalysis(statement).match(SQL_ANALYSIS_TOKEN_RE) ?? [];
}

function isSqlIdentifier(token: string | undefined): token is string {
  return Boolean(token && /^[A-Za-z_][\w$]*$/.test(token));
}

function matchingParenIndex(tokens: string[], openIndex: number): number {
  let depth = 0;
  for (let index = openIndex; index < tokens.length; index += 1) {
    if (tokens[index] === "(") depth += 1;
    if (tokens[index] === ")") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return tokens.length - 1;
}

function readDottedName(tokens: string[], start: number): { name: string | null; next: number } {
  if (!isSqlIdentifier(tokens[start])) return { name: null, next: start };
  const parts = [tokens[start]];
  let index = start + 1;
  while (index + 1 < tokens.length && tokens[index] === "." && isSqlIdentifier(tokens[index + 1])) {
    parts.push(tokens[index + 1]);
    index += 2;
  }
  return { name: parts.join("."), next: index };
}

function tablesAfterFrom(tokens: string[], fromIndex: number): string[] {
  const tables: string[] = [];
  let index = fromIndex + 1;
  let expectTable = true;
  let depth = 0;
  while (index < tokens.length) {
    const token = tokens[index];
    const lower = token.toLowerCase();
    if (token === "(") {
      depth += 1;
      index += 1;
      continue;
    }
    if (token === ")") {
      if (depth === 0) break;
      depth -= 1;
      index += 1;
      continue;
    }
    if (depth === 0 && SQL_ANALYSIS_CLAUSE_BOUNDARIES.has(lower)) break;
    if (depth === 0 && lower === ",") {
      expectTable = true;
      index += 1;
      continue;
    }
    if (depth === 0 && lower === "join") {
      expectTable = true;
      index += 1;
      continue;
    }
    if (depth === 0 && SQL_ANALYSIS_JOIN_TYPES.has(lower)) {
      index += 1;
      continue;
    }
    if (depth === 0 && expectTable) {
      if (lower === "select" || lower === "with") {
        expectTable = false;
        index += 1;
        continue;
      }
      const table = readDottedName(tokens, index);
      if (table.name) {
        tables.push(table.name);
        expectTable = false;
        index = table.next;
        continue;
      }
    }
    index += 1;
  }
  return tables;
}

function selectWildcardDetails(tokens: string[]): string[] {
  const details: string[] = [];
  tokens.forEach((token, selectIndex) => {
    if (token.toLowerCase() !== "select") return;
    let index = selectIndex + 1;
    let depth = 0;
    const topLevelTokens: Array<{ index: number; token: string }> = [];
    let fromIndex: number | null = null;
    while (index < tokens.length) {
      const current = tokens[index];
      const lower = current.toLowerCase();
      if (current === "(") depth += 1;
      else if (current === ")") {
        if (depth === 0) break;
        depth -= 1;
      } else if (depth === 0 && lower === "from") {
        fromIndex = index;
        break;
      } else if (depth === 0) {
        topLevelTokens.push({ index, token: current });
      }
      index += 1;
    }
    if (fromIndex == null) return;
    const hasWildcard = topLevelTokens.some((current, position) => {
      if (current.token !== "*") return false;
      const previous = position > 0 ? topLevelTokens[position - 1].token : "";
      const previousPrevious = position > 1 ? topLevelTokens[position - 2].token : "";
      const nextToken = position + 1 < topLevelTokens.length ? topLevelTokens[position + 1].token.toLowerCase() : "from";
      if (previous === "." && isSqlIdentifier(previousPrevious)) return true;
      return ["", ",", "distinct", "all"].includes(previous.toLowerCase()) && [",", "from"].includes(nextToken);
    });
    if (!hasWildcard) return;
    const tables = tablesAfterFrom(tokens, fromIndex);
    details.push(...(tables.length ? tables.slice(0, 4) : ["tabla no inferida"]));
  });
  return details;
}

function countContextualJoins(tokens: string[]): number {
  let count = 0;
  let inFromScope = false;
  let depth = 0;
  tokens.forEach((token) => {
    const lower = token.toLowerCase();
    if (token === "(") {
      depth += 1;
      return;
    }
    if (token === ")") {
      depth = Math.max(0, depth - 1);
      return;
    }
    if (lower === "from") {
      inFromScope = true;
      return;
    }
    if (depth === 0 && SQL_ANALYSIS_CLAUSE_BOUNDARIES.has(lower)) inFromScope = false;
    if (inFromScope && lower === "join") count += 1;
  });
  return count;
}

function countContextualUnions(tokens: string[]): number {
  return tokens.filter((token, index) => {
    if (token.toLowerCase() !== "union") return false;
    const nextToken = tokens[index + 1]?.toLowerCase() ?? "";
    return ["", "all", "distinct", "select", "with"].includes(nextToken);
  }).length;
}

function countContextualCtes(tokens: string[]): number {
  let count = 0;
  tokens.forEach((token, index) => {
    if (token.toLowerCase() !== "with") return;
    const previous = tokens[index - 1]?.toLowerCase() ?? "";
    if (!["", "(", "union", "all", "distinct"].includes(previous)) return;
    let cursor = index + 1;
    if (tokens[cursor]?.toLowerCase() === "recursive") cursor += 1;
    while (cursor + 2 < tokens.length) {
      if (!isSqlIdentifier(tokens[cursor])) break;
      if (tokens[cursor + 1]?.toLowerCase() !== "as" || tokens[cursor + 2] !== "(") break;
      count += 1;
      cursor = matchingParenIndex(tokens, cursor + 2) + 1;
      if (tokens[cursor] === ",") {
        cursor += 1;
        continue;
      }
      break;
    }
  });
  return count;
}

function compactQueryLzNumber(value?: number | null): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "sin dato";
  if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(1)}B`;
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return String(Math.round(value));
}

function formatQueryLzBytes(value?: number | null): string {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return "sin estimación";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let size = value;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  return `${size >= 10 ? size.toFixed(0) : size.toFixed(1)} ${units[unit]}`;
}

function formatAttachmentBytes(value?: number | null): string {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return "sin peso";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let size = value;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  return `${size >= 10 ? size.toFixed(0) : size.toFixed(1)} ${units[unit]}`;
}

function queryLzRule(code: string) {
  return QUERY_LZ_RULES.find((rule) => rule.code === code) ?? QUERY_LZ_RULES[0];
}

function formatQueryLzIssueSummary(errors: number, warnings: number): string {
  const parts: string[] = [];
  if (errors > 0) parts.push(`${errors} crítica${errors === 1 ? "" : "s"}`);
  if (warnings > 0) parts.push(`${warnings} alerta${warnings === 1 ? "" : "s"}`);
  return parts.join(" · ") || "OK";
}

function queryLzSqlFileName() {
  const now = new Date();
  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
    String(now.getHours()).padStart(2, "0"),
    String(now.getMinutes()).padStart(2, "0"),
    String(now.getSeconds()).padStart(2, "0"),
  ].join("");
  return `query_lz_${stamp}.sql`;
}

export function downloadQueryLzSql(sql: string) {
  const text = sql.endsWith("\n") ? sql : `${sql}\n`;
  const blob = new Blob([text], { type: "application/sql;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = queryLzSqlFileName();
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

async function copyTextToClipboard(text: string) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "true");
  textarea.style.position = "fixed";
  textarea.style.left = "-9999px";
  document.body.appendChild(textarea);
  textarea.select();
  const copied = document.execCommand("copy");
  textarea.remove();
  if (!copied) throw new Error("copy command failed");
}

function formatQueryLzHistoryDate(value?: string | null) {
  return value ? formatDate(value) : "sin fecha";
}

function formatQueryLzDuration(value?: number | null) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return "sin dato";
  if (value < 1000) return `${Math.round(value)} ms`;
  const seconds = value / 1000;
  if (seconds < 60) return `${seconds < 10 ? seconds.toFixed(1) : seconds.toFixed(0)} s`;
  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds % 60);
  return `${minutes}m ${rest}s`;
}

const QUERY_LZ_EXEC_LOG_PREFIX = "::dagflow:query_lz ";

type QueryLzStatementStatus = "waiting" | "running" | "success" | "failed" | "cancelled";

export interface QueryLzStatementRunState {
  index: number;
  total: number;
  status: QueryLzStatementStatus;
  statement: string;
  message?: string | null;
  updatedAt?: number;
  active?: boolean;
  returnsRows?: boolean;
  returning?: boolean;
}

export function compactQueryLzStatement(statement: string, maxLength = 160) {
  const compact = statement.replace(/\s+/g, " ").trim();
  if (compact.length <= maxLength) return compact;
  return `${compact.slice(0, maxLength - 3).trimEnd()}...`;
}

function queryLzStatementVerb(statement: string) {
  const match = statement.trim().match(/^([A-Za-z]+)/);
  return (match?.[1] ?? "SQL").toUpperCase();
}

export function queryLzStatementReturnsRows(statement: string) {
  const normalized = stripSqlForAnalysis(statement).toLowerCase().replace(/\s+/g, " ").trim();
  return normalized.startsWith("select") || normalized.startsWith("with");
}

export function queryLzStatementProducesPreviewRows(statement: string) {
  const normalized = stripSqlForAnalysis(statement).toLowerCase().replace(/\s+/g, " ").trim();
  return queryLzStatementReturnsRows(statement) || /^(show|describe|desc|explain)\b/.test(normalized);
}

function queryLzResultStatementIndexesFromRanges(statements: QueryLzStatementRange[]) {
  return statements.filter((item) => queryLzStatementReturnsRows(item.statement)).map((item) => item.index);
}

export function coerceQueryLzReturnStatementIndex(sql: string, rawIndex: unknown): number | null {
  const statements = splitSqlStatementsWithRanges(sql);
  const resultIndexes = queryLzResultStatementIndexesFromRanges(statements);
  if (!resultIndexes.length) return null;
  const requested = Number(rawIndex);
  if (Number.isFinite(requested) && resultIndexes.includes(requested)) return requested;
  return resultIndexes[0];
}

export function initialQueryLzStatementStates(sql: string, returnStatementIndex?: number | null): QueryLzStatementRunState[] {
  const statements = splitSqlStatementsWithRanges(sql);
  const selectedReturnIndex = returnStatementIndex ?? coerceQueryLzReturnStatementIndex(sql, null);
  return statements.map((item) => ({
    index: item.index,
    total: statements.length,
    status: "waiting",
    statement: compactQueryLzStatement(item.statement),
    returnsRows: queryLzStatementReturnsRows(item.statement),
    returning: selectedReturnIndex === item.index,
  }));
}

export function queryLzRunStateForActiveStatement(statement: QueryLzStatementRange): QueryLzStatementRunState {
  return {
    index: statement.index,
    total: 1,
    status: "waiting",
    statement: compactQueryLzStatement(statement.statement),
    active: true,
    returnsRows: queryLzStatementReturnsRows(statement.statement),
  };
}

export function parseQueryLzStatementLog(log: ExecutionLog): QueryLzStatementRunState | null {
  if (log.stream !== "system" || !log.line.startsWith(QUERY_LZ_EXEC_LOG_PREFIX)) return null;
  try {
    const payload = JSON.parse(log.line.slice(QUERY_LZ_EXEC_LOG_PREFIX.length)) as Partial<QueryLzStatementRunState>;
    const index = Number(payload.index);
    const total = Number(payload.total);
    const status = String(payload.status ?? "") as QueryLzStatementStatus;
    if (!Number.isFinite(index) || index <= 0) return null;
    if (!["running", "success", "failed", "cancelled"].includes(status)) return null;
    return {
      index,
      total: Number.isFinite(total) && total > 0 ? total : index,
      status,
      statement: compactQueryLzStatement(String(payload.statement ?? "")),
      message: typeof payload.message === "string" ? payload.message : null,
      updatedAt: Date.now(),
    };
  } catch {
    return null;
  }
}

export function mergeQueryLzStatementEvent(
  current: QueryLzStatementRunState[],
  event: QueryLzStatementRunState,
  fallback: QueryLzStatementRunState[],
) {
  const base = current.length ? current : fallback;
  if (base.length === 1 && event.total === 1) {
    const item = base[0];
    return [
      {
        ...item,
        status: event.status,
        message: event.message,
        updatedAt: event.updatedAt,
        statement: event.statement || item.statement,
      },
    ];
  }
  const byIndex = new Map(base.map((item) => [item.index, item]));
  byIndex.set(event.index, {
    ...(byIndex.get(event.index) ?? {
      index: event.index,
      total: event.total,
      status: "waiting" as const,
      statement: event.statement,
    }),
    ...event,
    statement: event.statement || byIndex.get(event.index)?.statement || `SQL #${event.index}`,
  });
  return [...byIndex.values()].sort((a, b) => a.index - b.index);
}

function firstQueryLzFromTable(sql: string): string {
  const tokens = sqlAnalysisTokens(sql);
  for (let index = 0; index < tokens.length; index += 1) {
    if (tokens[index].toLowerCase() !== "from") continue;
    const tables = tablesAfterFrom(tokens, index);
    if (tables.length) return tables[0];
  }
  return "";
}

interface QueryLzTableReference {
  id: string;
  table: string;
  clause: "FROM" | "JOIN" | "TABLE" | "CTE";
  line: number;
  statement: number;
  startColumn: number;
  endColumn: number;
  startOffset: number;
  endOffset: number;
  clauseStartOffset: number;
  clauseEndOffset: number;
  hasExplicitFromClause?: boolean;
  cteColumns?: string[];
}

interface QueryLzCteDefinition {
  name: string;
  columns: string[];
  nameStartOffset: number;
  nameEndOffset: number;
  bodyStartOffset: number;
  bodyEndOffset: number;
}

interface QueryLzCteParseResult {
  definitions: Map<string, QueryLzCteDefinition>;
  outerStartOffset: number;
}

interface QueryLzCteBodyScope {
  statement: QueryLzStatementRange;
  definition: QueryLzCteDefinition;
  startOffset: number;
  endOffset: number;
  body: string;
}

interface QueryLzContextReferenceMatch {
  reference: QueryLzTableReference;
  alternatives: QueryLzTableReference[];
}

type QueryLzColumnInsertionMode = "names" | "typed";

const QUERY_LZ_TABLE_LINE_RE = /\b(from|join)\s+([A-Za-z_][\w$]*\.[A-Za-z_][\w$]*(?:\.[A-Za-z_][\w$]*)?)\b/gi;
const QUERY_LZ_FROM_JOIN_NAME_RE = /\b(from|join)\s+([A-Za-z_][\w$]*)\b(?!\s*\.)/gi;
const QUERY_LZ_QUALIFIED_TABLE_RE = /\b([A-Za-z_][\w$]*\.[A-Za-z_][\w$]*(?:\.[A-Za-z_][\w$]*)?)\b/g;
const QUERY_LZ_CONDITION_BOUNDARY_WORDS = new Set([
  "group",
  "having",
  "order",
  "limit",
  "qualify",
  "distribute",
  "sort",
  "cluster",
  "window",
  "union",
  "except",
  "intersect",
]);
const QUERY_LZ_TRAILING_ALIAS_STOP_WORDS = new Set([
  "and",
  "between",
  "case",
  "current",
  "else",
  "end",
  "false",
  "following",
  "from",
  "in",
  "is",
  "not",
  "null",
  "or",
  "over",
  "partition",
  "preceding",
  "range",
  "rows",
  "then",
  "true",
  "when",
]);

function queryLzCursorLine(sql: string, cursor: number): number {
  const safeCursor = Math.max(0, Math.min(cursor, sql.length));
  return sql.slice(0, safeCursor).split("\n").length;
}

function queryLzLineColumnAtOffset(sql: string, offset: number): { line: number; column: number } {
  const safeOffset = Math.max(0, Math.min(offset, sql.length));
  const before = sql.slice(0, safeOffset).split("\n");
  return { line: before.length, column: before[before.length - 1].length + 1 };
}

function queryLzReferenceFromOffsets({
  sql,
  table,
  clause,
  statement,
  startOffset,
  endOffset,
  clauseStartOffset,
  clauseEndOffset,
  hasExplicitFromClause,
  cteColumns,
}: {
  sql: string;
  table: string;
  clause: QueryLzTableReference["clause"];
  statement: number;
  startOffset: number;
  endOffset: number;
  clauseStartOffset: number;
  clauseEndOffset: number;
  hasExplicitFromClause?: boolean;
  cteColumns?: string[];
}): QueryLzTableReference {
  const start = queryLzLineColumnAtOffset(sql, startOffset);
  return {
    id: `${start.line}:${start.column}:${table}`,
    table,
    clause,
    line: start.line,
    statement,
    startColumn: start.column,
    endColumn: start.column + table.length,
    startOffset,
    endOffset,
    clauseStartOffset,
    clauseEndOffset,
    hasExplicitFromClause,
    cteColumns,
  };
}

function queryLzMatchingParenOffset(text: string, openOffset: number): number {
  let depth = 0;
  for (let index = openOffset; index < text.length; index += 1) {
    const skipped = queryLzSkipSqlLiteral(text, index);
    if (skipped !== index) {
      index = skipped;
      continue;
    }
    if (text[index] === "(") depth += 1;
    else if (text[index] === ")") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

function queryLzTopLevelKeywordOffset(text: string, keyword: string, start = 0): number {
  let depth = 0;
  const lowerKeyword = keyword.toLowerCase();
  for (let index = Math.max(0, start); index < text.length; index += 1) {
    const skipped = queryLzSkipSqlLiteral(text, index);
    if (skipped !== index) {
      index = skipped;
      continue;
    }
    if (text[index] === "(") {
      depth += 1;
      continue;
    }
    if (text[index] === ")") {
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (depth !== 0) continue;
    const word = queryLzSqlWordAt(text, index);
    if (!word) continue;
    if (word.word === lowerKeyword) return index;
    index = word.end - 1;
  }
  return -1;
}

function queryLzSplitTopLevelComma(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    const skipped = queryLzSkipSqlLiteral(text, index);
    if (skipped !== index) {
      index = skipped;
      continue;
    }
    if (text[index] === "(") {
      depth += 1;
      continue;
    }
    if (text[index] === ")") {
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (text[index] === "," && depth === 0) {
      parts.push(text.slice(start, index).trim());
      start = index + 1;
    }
  }
  const tail = text.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

function queryLzStripWrappingIdentifier(raw: string): string {
  const cleaned = raw.trim();
  if ((cleaned.startsWith("`") && cleaned.endsWith("`")) || (cleaned.startsWith('"') && cleaned.endsWith('"'))) {
    return cleaned.slice(1, -1).replace(/``/g, "`").replace(/""/g, '"');
  }
  return cleaned;
}

function queryLzExpressionColumnName(expression: string): string | null {
  const cleaned = expression.trim().replace(/\s+/g, " ");
  if (!cleaned || cleaned === "*") return null;
  const explicitAlias = /\bas\s+(`[^`]+`|"[^"]+"|[A-Za-z_][\w$]*)\s*$/i.exec(cleaned);
  if (explicitAlias) return queryLzStripWrappingIdentifier(explicitAlias[1]);

  const trailingAlias = /\s+(`[^`]+`|"[^"]+"|[A-Za-z_][\w$]*)\s*$/.exec(cleaned);
  if (trailingAlias) {
    const alias = queryLzStripWrappingIdentifier(trailingAlias[1]);
    if (alias && !QUERY_LZ_TRAILING_ALIAS_STOP_WORDS.has(alias.toLowerCase())) return alias;
  }

  const simpleName = /(?:^|\.)([A-Za-z_][\w$]*)$/.exec(cleaned);
  return simpleName ? simpleName[1] : null;
}

function queryLzSelectOutputColumns(selectSql: string): string[] {
  const selectOffset = queryLzTopLevelKeywordOffset(selectSql, "select");
  if (selectOffset < 0) return [];
  const fromOffset = queryLzTopLevelKeywordOffset(selectSql, "from", selectOffset + 6);
  if (fromOffset < 0) return [];
  const list = selectSql.slice(selectOffset + 6, fromOffset).replace(/^\s*distinct\b/i, "").trim();
  return queryLzSplitTopLevelComma(list)
    .map(queryLzExpressionColumnName)
    .filter((name): name is string => Boolean(name));
}

function queryLzCteDefinitions(statement: string): QueryLzCteParseResult {
  const definitions = new Map<string, QueryLzCteDefinition>();
  const withOffset = queryLzTopLevelKeywordOffset(statement, "with");
  if (withOffset < 0) return { definitions, outerStartOffset: 0 };
  let cursor = withOffset + 4;
  const recursive = /^\s*recursive\b/i.exec(statement.slice(cursor));
  if (recursive) cursor += recursive[0].length;

  while (cursor < statement.length) {
    while (/\s|,/.test(statement[cursor] ?? "")) cursor += 1;
    const nameMatch = /^[A-Za-z_][\w$]*/.exec(statement.slice(cursor));
    if (!nameMatch) break;
    const name = nameMatch[0];
    const nameStartOffset = cursor;
    cursor += name.length;
    const nameEndOffset = cursor;
    while (/\s/.test(statement[cursor] ?? "")) cursor += 1;

    let declaredColumns: string[] = [];
    if (statement[cursor] === "(") {
      const declaredEnd = queryLzMatchingParenOffset(statement, cursor);
      if (declaredEnd < 0) break;
      declaredColumns = queryLzSplitTopLevelComma(statement.slice(cursor + 1, declaredEnd))
        .map(queryLzStripWrappingIdentifier)
        .filter(Boolean);
      cursor = declaredEnd + 1;
      while (/\s/.test(statement[cursor] ?? "")) cursor += 1;
    }

    const asMatch = /^as\b/i.exec(statement.slice(cursor));
    if (!asMatch) break;
    cursor += asMatch[0].length;
    while (/\s/.test(statement[cursor] ?? "")) cursor += 1;
    if (statement[cursor] !== "(") break;
    const bodyEnd = queryLzMatchingParenOffset(statement, cursor);
    if (bodyEnd < 0) {
      const bodyStart = cursor + 1;
      const body = statement.slice(bodyStart);
      const columns = declaredColumns.length ? declaredColumns : queryLzSelectOutputColumns(body);
      definitions.set(name.toLowerCase(), {
        name,
        columns,
        nameStartOffset,
        nameEndOffset,
        bodyStartOffset: bodyStart,
        bodyEndOffset: statement.length,
      });
      return { definitions, outerStartOffset: statement.length };
    }
    const bodyStart = cursor + 1;
    const body = statement.slice(cursor + 1, bodyEnd);
    const columns = declaredColumns.length ? declaredColumns : queryLzSelectOutputColumns(body);
    definitions.set(name.toLowerCase(), {
      name,
      columns,
      nameStartOffset,
      nameEndOffset,
      bodyStartOffset: bodyStart,
      bodyEndOffset: bodyEnd,
    });
    cursor = bodyEnd + 1;
    while (/\s/.test(statement[cursor] ?? "")) cursor += 1;
    if (statement[cursor] !== ",") break;
    cursor += 1;
  }

  while (/\s/.test(statement[cursor] ?? "")) cursor += 1;
  return { definitions, outerStartOffset: cursor };
}

function queryLzTableReferences(sql: string): QueryLzTableReference[] {
  const references: QueryLzTableReference[] = [];
  const statements = splitSqlStatementsWithRanges(sql);
  statements.forEach((statementRange) => {
    const statement = statementRange.statement;
    const statementReferences: QueryLzTableReference[] = [];
    const cteInfo = queryLzCteDefinitions(statement);
    const cteDefinitions = cteInfo.definitions;
    QUERY_LZ_TABLE_LINE_RE.lastIndex = 0;
    let match = QUERY_LZ_TABLE_LINE_RE.exec(statement);
    while (match) {
      const clause = match[1].toUpperCase() === "JOIN" ? "JOIN" : "FROM";
      const table = match[2];
      const tableOffset = match[0].length - table.length;
      const clauseStartOffset = statementRange.start + match.index;
      const startOffset = statementRange.start + match.index + tableOffset;
      statementReferences.push(
        queryLzReferenceFromOffsets({
          sql,
          table,
          clause,
          statement: statementRange.index,
          startOffset,
          endOffset: startOffset + table.length,
          clauseStartOffset,
          clauseEndOffset: statementRange.start + match.index + match[0].length,
          hasExplicitFromClause: true,
        }),
      );
      match = QUERY_LZ_TABLE_LINE_RE.exec(statement);
    }

    if (cteDefinitions.size) {
      QUERY_LZ_FROM_JOIN_NAME_RE.lastIndex = 0;
      let cteMatch = QUERY_LZ_FROM_JOIN_NAME_RE.exec(statement);
      while (cteMatch) {
        const name = cteMatch[2];
        const definition = cteDefinitions.get(name.toLowerCase());
        if (definition) {
          const tableOffset = cteMatch[0].length - name.length;
          const clauseStartOffset = statementRange.start + cteMatch.index;
          const startOffset = statementRange.start + cteMatch.index + tableOffset;
          statementReferences.push(
            queryLzReferenceFromOffsets({
              sql,
              table: name,
              clause: "CTE",
              statement: statementRange.index,
              startOffset,
              endOffset: startOffset + name.length,
              clauseStartOffset,
              clauseEndOffset: statementRange.start + cteMatch.index + cteMatch[0].length,
              hasExplicitFromClause: true,
              cteColumns: definition.columns,
            }),
          );
        }
        cteMatch = QUERY_LZ_FROM_JOIN_NAME_RE.exec(statement);
      }

      const standaloneRanges = [
        { start: Math.max(0, cteInfo.outerStartOffset), end: statement.length },
        ...Array.from(cteDefinitions.values()).map((definition) => ({
          start: definition.bodyStartOffset,
          end: definition.bodyEndOffset,
        })),
      ];
      standaloneRanges.forEach((range) => {
        const standaloneCteTokenRe = /\b([A-Za-z_][\w$]*)\b(?!\s*\.)/g;
        standaloneCteTokenRe.lastIndex = Math.max(0, range.start);
        let tokenMatch = standaloneCteTokenRe.exec(statement);
        while (tokenMatch && tokenMatch.index < range.end) {
          const name = tokenMatch[1];
          const definition = cteDefinitions.get(name.toLowerCase());
          if (definition) {
            const startInStatement = tokenMatch.index;
            const alreadyReferenced = statementReferences.some(
              (reference) => reference.startOffset === statementRange.start + startInStatement,
            );
            const beforeToken = statement.slice(0, startInStatement).trimEnd();
            const previousWord = /([A-Za-z_][\w$]*)$/.exec(beforeToken)?.[1]?.toLowerCase() ?? "";
            if (!alreadyReferenced && previousWord !== "from" && previousWord !== "join") {
              const startOffset = statementRange.start + startInStatement;
              statementReferences.push(
                queryLzReferenceFromOffsets({
                  sql,
                  table: name,
                  clause: "CTE",
                  statement: statementRange.index,
                  startOffset,
                  endOffset: startOffset + name.length,
                  clauseStartOffset: startOffset,
                  clauseEndOffset: startOffset + name.length,
                  hasExplicitFromClause: false,
                  cteColumns: definition.columns,
                }),
              );
            }
          }
          tokenMatch = standaloneCteTokenRe.exec(statement);
        }
      });
    }

    if (!statementReferences.length) {
      QUERY_LZ_QUALIFIED_TABLE_RE.lastIndex = 0;
      let qualifiedMatch = QUERY_LZ_QUALIFIED_TABLE_RE.exec(statement);
      while (qualifiedMatch) {
        const table = qualifiedMatch[1];
        const startOffset = statementRange.start + qualifiedMatch.index;
        statementReferences.push(
          queryLzReferenceFromOffsets({
            sql,
            table,
            clause: "TABLE",
            statement: statementRange.index,
            startOffset,
            endOffset: startOffset + table.length,
            clauseStartOffset: startOffset,
            clauseEndOffset: startOffset + table.length,
            hasExplicitFromClause: false,
          }),
        );
        qualifiedMatch = QUERY_LZ_QUALIFIED_TABLE_RE.exec(statement);
      }
    }
    references.push(...statementReferences);
  });

  if (!references.length && sql.trim()) {
    sql.split("\n").forEach((rawLine, index) => {
      const lineStartOffset = sql.split("\n").slice(0, index).reduce((total, line) => total + line.length + 1, 0);
      const line = rawLine.replace(/--.*$/, "");
      QUERY_LZ_QUALIFIED_TABLE_RE.lastIndex = 0;
      let match = QUERY_LZ_QUALIFIED_TABLE_RE.exec(line);
      while (match) {
        const table = match[1];
        const startOffset = lineStartOffset + match.index;
        references.push(
          queryLzReferenceFromOffsets({
            sql,
            table,
            clause: "TABLE",
            statement: 1,
            startOffset,
            endOffset: startOffset + table.length,
            clauseStartOffset: startOffset,
            clauseEndOffset: startOffset + table.length,
            hasExplicitFromClause: false,
          }),
        );
        match = QUERY_LZ_QUALIFIED_TABLE_RE.exec(line);
      }
    });
  }

  return references;
}

function activeQueryLzTableReference(
  sql: string,
  cursor: number,
  references: QueryLzTableReference[],
): QueryLzTableReference | null {
  if (!references.length) return null;
  const activeLine = queryLzCursorLine(sql, cursor);
  const lineStart = sql.split("\n").slice(0, activeLine - 1).join("\n").length + (activeLine > 1 ? 1 : 0);
  const column = Math.max(1, cursor - lineStart + 1);
  const sameLine = references.filter((reference) => reference.line === activeLine);
  if (sameLine.length) {
    return (
      sameLine.find((reference) => column <= reference.endColumn + 2) ??
      sameLine[sameLine.length - 1]
    );
  }
  return references.find((reference) => reference.line > activeLine) ?? references[references.length - 1];
}

function uniqueQueryLzTableReferences(references: QueryLzTableReference[]): QueryLzTableReference[] {
  const seen = new Set<string>();
  return references.filter((reference) => {
    const key = reference.table.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function queryLzColumnExpression(column: string): string {
  const cleaned = String(column || "").trim();
  if (/^[A-Za-z_][\w$]*$/.test(cleaned)) return cleaned;
  return `\`${cleaned.replace(/`/g, "``")}\``;
}

function queryLzColumnTypeExpression(type: string | null | undefined): string {
  const cleaned = String(type || "").trim().replace(/\s+/g, " ");
  return cleaned ? cleaned.toUpperCase() : "STRING";
}

function buildQueryLzSelectStatement(table: string, columns: string[]): string {
  const selected = columns.map(queryLzColumnExpression);
  return `SELECT\n  ${selected.join(",\n  ")}\nFROM ${table.trim()}\nLIMIT 100;`;
}

function replaceQueryLzWildcardSelect(sql: string, table: string, columns: string[]): string | null {
  const selectedSql = buildQueryLzSelectStatement(table, columns).replace(/\nLIMIT 100;$/, "");
  const wildcardPattern = /^\s*select\s+\*\s+from\s+[A-Za-z_][\w$]*(?:\.[A-Za-z_][\w$]*){0,2}/i;
  if (!wildcardPattern.test(sql)) return null;
  return sql.replace(wildcardPattern, selectedSql);
}

function addQueryLzLimit(sql: string, limit = 100): string {
  const trimmed = sql.trim();
  if (!trimmed) return `LIMIT ${limit};`;
  if (/\blimit\s+\d+\s*;?\s*$/i.test(trimmed)) return sql;
  return `${trimmed.replace(/;+\s*$/, "")}\nLIMIT ${limit};`;
}

function queryLzScratchLimitSql(sql: string, reference: QueryLzTableReference, limit = 100): string {
  const statement = queryLzStatementForReference(sql, reference);
  return addQueryLzLimit(normalizeQueryLzTableStatement(statement.statement, reference), limit);
}

function queryLzScratchShowTableStatsSql(reference: QueryLzTableReference): string {
  return `SHOW TABLE STATS ${reference.table};`;
}

function queryLzTableReferenceAt(
  references: QueryLzTableReference[],
  line: number,
  column: number,
): QueryLzTableReference | null {
  return (
    references.find(
      (reference) =>
        reference.line === line &&
        column >= reference.startColumn &&
        column < reference.endColumn,
    ) ?? null
  );
}

function queryLzContextReferenceForMenu(
  sql: string,
  references: QueryLzTableReference[],
  line: number,
  column: number,
): QueryLzContextReferenceMatch | null {
  const exact = queryLzTableReferenceAt(references, line, column);
  const referencesOnLine = (targetLine: number) =>
    references
      .filter((reference) => reference.line === targetLine)
      .sort((left, right) => left.startColumn - right.startColumn || left.endColumn - right.endColumn);
  const sameLine = referencesOnLine(line);
  if (exact) return { reference: exact, alternatives: sameLine };

  const spanForReference = (reference: QueryLzTableReference) => {
    const clauseStart = queryLzLineColumnAtOffset(sql, reference.clauseStartOffset);
    const clauseEnd = queryLzLineColumnAtOffset(sql, reference.clauseEndOffset);
    const startColumn = Math.max(1, Math.min(clauseStart.column, reference.startColumn));
    const endColumn = Math.max(clauseEnd.column, reference.endColumn);
    return {
      reference,
      startColumn,
      endColumn,
      centerColumn: (startColumn + endColumn) / 2,
    };
  };
  const chooseOnLine = (lineReferences: QueryLzTableReference[]) => {
    if (!lineReferences.length) return null;
    const spans = lineReferences.map(spanForReference).sort((left, right) => left.centerColumn - right.centerColumn);
    const direct = spans.find((span) => column >= span.startColumn - 3 && column <= span.endColumn + 3);
    if (direct) return direct.reference;
    for (let index = 0; index < spans.length; index += 1) {
      const leftBoundary =
        index === 0 ? Number.NEGATIVE_INFINITY : (spans[index - 1].centerColumn + spans[index].centerColumn) / 2;
      const rightBoundary =
        index === spans.length - 1 ? Number.POSITIVE_INFINITY : (spans[index].centerColumn + spans[index + 1].centerColumn) / 2;
      if (column >= leftBoundary && column < rightBoundary) return spans[index].reference;
    }
    return spans.at(-1)?.reference ?? null;
  };
  const sameLineReference = chooseOnLine(sameLine);
  if (sameLineReference) return { reference: sameLineReference, alternatives: sameLine };

  const nearbyLineNumber =
    [line - 1, line + 1].find((candidateLine) => referencesOnLine(candidateLine).length > 0) ?? null;
  if (nearbyLineNumber != null) {
    const nearbyReferences = referencesOnLine(nearbyLineNumber);
    const nearbyReference = chooseOnLine(nearbyReferences);
    if (nearbyReference) return { reference: nearbyReference, alternatives: nearbyReferences };
  }

  const scoredReference = (reference: QueryLzTableReference, linePenalty = 0) => {
    const span = spanForReference(reference);
    return {
      reference,
      score: Math.abs(column - span.centerColumn) + linePenalty,
    };
  };
  const nearbyLine = references
    .filter((reference) => Math.abs(reference.line - line) <= 1)
    .map((reference) => scoredReference(reference, Math.abs(reference.line - line) * 100))
    .sort((left, right) => left.score - right.score || left.reference.line - right.reference.line);
  const fallback = nearbyLine[0]?.reference ?? null;
  if (!fallback) return null;
  return { reference: fallback, alternatives: referencesOnLine(fallback.line) };
}

function queryLzPartitionValues(values: string[]): string[] {
  return [...values].sort((left, right) =>
    right.localeCompare(left, undefined, { numeric: true, sensitivity: "base" }),
  );
}

function queryLzSqlLiteral(value: string): string {
  const trimmed = String(value ?? "").trim();
  if (/^[+-]?\d+(?:\.\d+)?$/.test(trimmed)) return trimmed;
  return `'${trimmed.replace(/'/g, "''")}'`;
}

function queryLzPartitionCondition(column: string, value: string): string {
  const trimmedValue = String(value ?? "").trim();
  return `${queryLzColumnExpression(column)} = ${trimmedValue ? queryLzSqlLiteral(trimmedValue) : ""}`;
}

function queryLzStatementForReference(sql: string, reference: QueryLzTableReference | null): QueryLzStatementRange {
  const statements = splitSqlStatementsWithRanges(sql);
  const cursor = reference?.startOffset ?? sql.length;
  const statement =
    statements.find((item) => cursor >= item.start && cursor <= item.end) ??
    statements.find((item) => item.index === reference?.statement) ??
    statements[statements.length - 1];
  if (statement) return statement;
  return { index: 1, statement: "", start: 0, end: sql.length };
}

function replaceQueryLzStatementRange(
  sql: string,
  statement: QueryLzStatementRange,
  nextStatement: string,
): string {
  const suffixMatch = sql.slice(statement.end).match(/^[ \t]*;/);
  const suffixEnd = statement.end + (suffixMatch?.[0].length ?? 0);
  const suffix = suffixMatch ? ";" : "";
  return `${sql.slice(0, statement.start)}${nextStatement}${suffix}${sql.slice(suffixEnd)}`;
}

function replaceQueryLzTextRange(sql: string, startOffset: number, endOffset: number, nextText: string): string {
  const start = Math.max(0, Math.min(sql.length, startOffset));
  const end = Math.max(start, Math.min(sql.length, endOffset));
  return `${sql.slice(0, start)}${nextText}${sql.slice(end)}`;
}

function queryLzContainingCteBodyScope(sql: string, reference: QueryLzTableReference): QueryLzCteBodyScope | null {
  const statement = queryLzStatementForReference(sql, reference);
  const relativeStart = reference.startOffset - statement.start;
  const cteInfo = queryLzCteDefinitions(statement.statement);
  const definitions = Array.from(cteInfo.definitions.values())
    .filter(
      (definition) =>
        relativeStart >= definition.bodyStartOffset &&
        relativeStart <= definition.bodyEndOffset,
    )
    .sort(
      (left, right) =>
        right.bodyStartOffset - left.bodyStartOffset ||
        left.bodyEndOffset - right.bodyEndOffset,
    );
  const definition = definitions[0] ?? null;
  if (!definition) return null;
  const startOffset = statement.start + definition.bodyStartOffset;
  const endOffset = statement.start + definition.bodyEndOffset;
  return {
    statement,
    definition,
    startOffset,
    endOffset,
    body: sql.slice(startOffset, endOffset),
  };
}

function queryLzReferenceInStatement(
  sql: string,
  reference: QueryLzTableReference,
): { statement: QueryLzStatementRange; relativeClauseStart: number; hasFromClause: boolean } {
  const statement = queryLzStatementForReference(sql, reference);
  const relativeClauseStart = Math.max(0, Math.min(statement.statement.length, reference.clauseStartOffset - statement.start));
  const hasFromClause = Boolean(reference.hasExplicitFromClause ?? (reference.clause === "FROM" || reference.clause === "JOIN"));
  return { statement, relativeClauseStart, hasFromClause };
}

function queryLzSqlWordAt(text: string, index: number): { word: string; end: number } | null {
  if (index > 0 && /[A-Za-z0-9_$]/.test(text[index - 1])) return null;
  const match = /^[A-Za-z_][\w$]*/.exec(text.slice(index));
  if (!match) return null;
  const end = index + match[0].length;
  if (/[A-Za-z0-9_$]/.test(text[end] ?? "")) return null;
  return { word: match[0].toLowerCase(), end };
}

function queryLzSkipSqlLiteral(text: string, index: number): number {
  const char = text[index];
  const next = text[index + 1];
  if (char === "-" && next === "-") {
    const newline = text.indexOf("\n", index + 2);
    return newline >= 0 ? newline : text.length;
  }
  if (char === "/" && next === "*") {
    const end = text.indexOf("*/", index + 2);
    return end >= 0 ? end + 1 : text.length;
  }
  if (char !== "'" && char !== '"' && char !== "`") return index;
  let cursor = index + 1;
  while (cursor < text.length) {
    if (text[cursor] === char) {
      if (text[cursor + 1] === char) {
        cursor += 2;
        continue;
      }
      return cursor;
    }
    cursor += 1;
  }
  return text.length;
}

function queryLzParenDepthAt(text: string, offset: number): number {
  const end = Math.max(0, Math.min(offset, text.length));
  let depth = 0;
  for (let index = 0; index < end; index += 1) {
    const skipped = queryLzSkipSqlLiteral(text, index);
    if (skipped !== index) {
      index = skipped;
      continue;
    }
    if (text[index] === "(") depth += 1;
    else if (text[index] === ")") depth = Math.max(0, depth - 1);
  }
  return depth;
}

function queryLzPreviousFromStart(body: string, referenceStart: number): number | null {
  const end = Math.max(0, Math.min(referenceStart, body.length));
  const targetDepth = queryLzParenDepthAt(body, end);
  let depth = 0;
  let lastFrom: number | null = null;
  for (let index = 0; index < end; index += 1) {
    const skipped = queryLzSkipSqlLiteral(body, index);
    if (skipped !== index) {
      index = skipped;
      continue;
    }
    const char = body[index];
    if (char === "(") {
      depth += 1;
      continue;
    }
    if (char === ")") {
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (depth !== targetDepth) continue;
    const word = queryLzSqlWordAt(body, index);
    if (!word) continue;
    if (word.word === "select") lastFrom = null;
    if (word.word === "from") lastFrom = index;
    index = word.end - 1;
  }
  return lastFrom;
}

function queryLzSelectBeforeClauseStart(body: string, referenceStart: number): { start: number; end: number } | null {
  const end = Math.max(0, Math.min(referenceStart, body.length));
  const targetDepth = queryLzParenDepthAt(body, end);
  let depth = 0;
  let lastSelect: { start: number; end: number } | null = null;
  for (let index = 0; index < end; index += 1) {
    const skipped = queryLzSkipSqlLiteral(body, index);
    if (skipped !== index) {
      index = skipped;
      continue;
    }
    const char = body[index];
    if (char === "(") {
      depth += 1;
      continue;
    }
    if (char === ")") {
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (depth !== targetDepth) continue;
    const word = queryLzSqlWordAt(body, index);
    if (!word) continue;
    if (word.word === "select") lastSelect = { start: index, end: word.end };
    index = word.end - 1;
  }
  return lastSelect;
}

function queryLzWithPrefixEnd(body: string): number | null {
  const normalized = stripSqlForAnalysis(body).toLowerCase().replace(/\s+/g, " ").trim();
  if (!normalized.startsWith("with")) return null;
  const cteInfo = queryLzCteDefinitions(body);
  return cteInfo.definitions.size ? cteInfo.outerStartOffset : null;
}

function queryLzConditionInsertionDetails(
  body: string,
  searchStart: number,
): { boundaryIndex: number; hasWhere: boolean } {
  const start = Math.max(0, Math.min(searchStart, body.length));
  const baseDepth = queryLzParenDepthAt(body, start);
  let depth = baseDepth;
  let hasWhere = false;
  for (let index = start; index < body.length; index += 1) {
    const skipped = queryLzSkipSqlLiteral(body, index);
    if (skipped !== index) {
      index = skipped;
      continue;
    }
    const char = body[index];
    if (char === "(") {
      depth += 1;
      continue;
    }
    if (char === ")") {
      if (depth <= baseDepth) return { boundaryIndex: index, hasWhere };
      depth -= 1;
      continue;
    }
    if (depth !== baseDepth) continue;
    const word = queryLzSqlWordAt(body, index);
    if (!word) continue;
    if (word.word === "where") {
      hasWhere = true;
    } else if (QUERY_LZ_CONDITION_BOUNDARY_WORDS.has(word.word)) {
      return { boundaryIndex: index, hasWhere };
    }
    index = word.end - 1;
  }
  return { boundaryIndex: body.length, hasWhere };
}

function normalizeQueryLzTableStatement(statement: string, reference: QueryLzTableReference): string {
  const body = statement.trim().replace(/;+\s*$/, "");
  if (!body) return `SELECT *\nFROM ${reference.table}`;
  const normalized = stripSqlForAnalysis(body).toLowerCase().replace(/\s+/g, " ").trim();
  if (/^with\b/.test(normalized)) {
    const withPrefixEnd = queryLzWithPrefixEnd(body);
    if (withPrefixEnd != null) {
      const prefix = body.slice(0, withPrefixEnd).trimEnd();
      const tail = body.slice(withPrefixEnd).trim();
      const normalizedTail = stripSqlForAnalysis(tail).toLowerCase().replace(/\s+/g, " ").trim();
      if (!tail || normalizedTail === reference.table.toLowerCase()) {
        return `${prefix}\nSELECT *\nFROM ${reference.table}`;
      }
      if (/^from\b/.test(normalizedTail)) return `${prefix}\nSELECT *\n${tail}`;
    }
    return body;
  }
  if (/^select\b/.test(normalized)) return body;
  if (/^from\b/.test(normalized)) return `SELECT *\n${body}`;
  return `SELECT *\nFROM ${reference.table}`;
}

function queryLzColumnListBlock(columns: string[]): string {
  return columns.map(queryLzColumnExpression).filter(Boolean).join(",\n  ");
}

function queryLzTypedColumnListBlock(columns: QueryLzTableColumn[]): string {
  const selected = columns
    .map((column) => {
      const rawName = String(column.name || "").trim();
      if (!rawName) return null;
      return {
        name: queryLzColumnExpression(rawName),
        type: queryLzColumnTypeExpression(column.type),
      };
    })
    .filter((column): column is { name: string; type: string } => Boolean(column));
  if (!selected.length) return "";
  const nameWidth = Math.max(...selected.map((column) => column.name.length));
  return selected
    .map((column, index) => {
      const suffix = index === selected.length - 1 ? "" : ",";
      return `${column.name.padEnd(nameWidth + 2, " ")}${column.type}${suffix}`;
    })
    .join("\n  ");
}

function queryLzScopedBodyReplacement(rawBody: string, nextBody: string): string {
  const leading = rawBody.match(/^\s*/)?.[0] ?? "";
  const trailing = rawBody.match(/\s*$/)?.[0] ?? "";
  const prefix = leading.includes("\n") ? "\n" : leading;
  const suffix = trailing.includes("\n") ? "\n" : trailing;
  return `${prefix}${nextBody}${suffix}`;
}

function queryLzColumnBodyWithBlock(
  rawBody: string,
  reference: QueryLzTableReference,
  relativeClauseStart: number,
  hasFromClause: boolean,
  columnBlock: string,
): string {
  const leadingLength = rawBody.length - rawBody.trimStart().length;
  const body = rawBody.trim().replace(/;+\s*$/, "");
  const scopedClauseStart = Math.max(0, Math.min(body.length, relativeClauseStart - leadingLength));
  if (!body || reference.clause === "TABLE" || !hasFromClause) {
    if (body) {
      const prefix = body.slice(0, Math.max(0, Math.min(body.length, reference.startOffset - reference.clauseStartOffset + scopedClauseStart))).trimEnd();
      if (prefix) return `${prefix}\nSELECT\n  ${columnBlock}\nFROM ${reference.table}`;
    }
    return `SELECT\n  ${columnBlock}\nFROM ${reference.table}`;
  }

  const fromStart =
    reference.clause === "JOIN"
      ? queryLzPreviousFromStart(body, scopedClauseStart) ?? scopedClauseStart
      : scopedClauseStart;
  const beforeFrom = body.slice(0, fromStart);
  const fromAndAfter = body.slice(fromStart).trimStart();
  const selectMatch = queryLzSelectBeforeClauseStart(body, fromStart);
  if (!selectMatch) {
    const prefix = beforeFrom.trimEnd();
    if (prefix) return `${prefix}\nSELECT\n  ${columnBlock}\n${fromAndAfter}`;
    return `SELECT\n  ${columnBlock}\n${fromAndAfter}`;
  }

  const prefix = beforeFrom.slice(0, selectMatch.end).trimEnd();
  return `${prefix}\n  ${columnBlock}\n${fromAndAfter}`;
}

function addQueryLzColumnBlockToStatement(
  sql: string,
  reference: QueryLzTableReference,
  columnBlock: string,
): string {
  if (!columnBlock.trim()) return sql;
  const { statement, relativeClauseStart, hasFromClause } = queryLzReferenceInStatement(sql, reference);
  const cteScope = queryLzContainingCteBodyScope(sql, reference);
  if (cteScope) {
    const nextBody = queryLzColumnBodyWithBlock(
      cteScope.body,
      reference,
      reference.clauseStartOffset - cteScope.startOffset,
      hasFromClause,
      columnBlock,
    );
    return replaceQueryLzTextRange(
      sql,
      cteScope.startOffset,
      cteScope.endOffset,
      queryLzScopedBodyReplacement(cteScope.body, nextBody),
    );
  }
  const body = statement.statement.trim().replace(/;+\s*$/, "");
  if (!body || reference.clause === "TABLE" || !hasFromClause) {
    if (body && reference.clause === "CTE") {
      const withPrefixEnd = queryLzWithPrefixEnd(body);
      if (withPrefixEnd != null) {
        const prefix = body.slice(0, withPrefixEnd).trimEnd();
        return replaceQueryLzStatementRange(sql, statement, `${prefix}\nSELECT\n  ${columnBlock}\nFROM ${reference.table}`);
      }
    }
    if (body) {
      const referenceStart = Math.max(0, Math.min(body.length, reference.startOffset - statement.start));
      const prefix = body.slice(0, referenceStart).trimEnd();
      if (prefix) {
        return replaceQueryLzStatementRange(sql, statement, `${prefix}\nSELECT\n  ${columnBlock}\nFROM ${reference.table}`);
      }
    }
    return replaceQueryLzStatementRange(sql, statement, `SELECT\n  ${columnBlock}\nFROM ${reference.table}`);
  }

  return replaceQueryLzStatementRange(
    sql,
    statement,
    queryLzColumnBodyWithBlock(statement.statement, reference, relativeClauseStart, hasFromClause, columnBlock),
  );
}

function addQueryLzColumnsToStatement(
  sql: string,
  reference: QueryLzTableReference,
  columns: string[],
): string {
  return addQueryLzColumnBlockToStatement(sql, reference, queryLzColumnListBlock(columns));
}

function addQueryLzTypedColumnsToStatement(
  sql: string,
  reference: QueryLzTableReference,
  columns: QueryLzTableColumn[],
): string {
  return addQueryLzColumnBlockToStatement(sql, reference, queryLzTypedColumnListBlock(columns));
}

function addQueryLzConditionToStatement(
  sql: string,
  reference: QueryLzTableReference | null,
  condition: string,
): string {
  const statement = queryLzStatementForReference(sql, reference);
  let body = statement.statement.trim().replace(/;+\s*$/, "");
  let searchStart = body.length;
  if (reference) {
    const normalized = stripSqlForAnalysis(body).toLowerCase().replace(/\s+/g, " ").trim();
    const hasFromClause = Boolean(reference.hasExplicitFromClause ?? (reference.clause === "FROM" || reference.clause === "JOIN"));
    if (!body || reference.clause === "TABLE" || !hasFromClause) {
      const withPrefixEnd = body && reference.clause === "CTE" ? queryLzWithPrefixEnd(body) : null;
      body =
        withPrefixEnd != null
          ? `${body.slice(0, withPrefixEnd).trimEnd()}\nSELECT *\nFROM ${reference.table}`
          : `SELECT *\nFROM ${reference.table}`;
      searchStart = body.length;
    } else if (/^from\b/.test(normalized)) {
      const prefix = "SELECT *\n";
      body = `${prefix}${body}`;
      searchStart = Math.max(0, Math.min(body.length, reference.endOffset - statement.start + prefix.length));
    } else {
      body = normalizeQueryLzTableStatement(body, reference);
      searchStart = Math.max(0, Math.min(body.length, reference.endOffset - statement.start));
    }
  }
  const { boundaryIndex, hasWhere } = queryLzConditionInsertionDetails(body, searchStart);
  const beforeBoundary = body.slice(0, boundaryIndex).trimEnd();
  const boundary = body.slice(boundaryIndex).trimStart();
  const nextStatement = [
    beforeBoundary
      ? `${beforeBoundary}\n${hasWhere ? "  AND" : "WHERE"} ${condition}`
      : `WHERE ${condition}`,
    boundary,
  ]
    .filter(Boolean)
    .join("\n");
  return replaceQueryLzStatementRange(sql, statement, nextStatement);
}

function addQueryLzPartitionFilter(
  sql: string,
  reference: QueryLzTableReference | null,
  column: string,
  value: string,
): string {
  const condition = queryLzPartitionCondition(column, value);
  return addQueryLzConditionToStatement(sql, reference, condition);
}

function queryLzPartitionFiltersFromColumns(
  columns: QueryLzPartitionColumn[],
  options: { includeValues?: boolean } = {},
): { column: string; value: string }[] {
  const includeValues = options.includeValues ?? true;
  return columns
    .map((column) => ({
      column: column.name,
      value: includeValues ? queryLzPartitionValues(column.values)[0] ?? "" : "",
    }))
    .filter((item) => item.column.trim() && (!includeValues || item.value.trim()));
}

function addQueryLzPartitionFilters(
  sql: string,
  reference: QueryLzTableReference | null,
  filters: { column: string; value: string }[],
): string {
  const conditions = filters
    .map((filter) => queryLzPartitionCondition(filter.column, filter.value))
    .filter(Boolean);
  if (!conditions.length) return sql;
  return addQueryLzConditionToStatement(sql, reference, conditions.join("\n  AND "));
}

export function analyzeQueryLzPractices(sql: string): QueryLzPracticeIssue[] {
  const issues: QueryLzPracticeIssue[] = [];
  splitSqlStatementsForAnalysis(sql).forEach((statement, statementIndex) => {
    const tokens = sqlAnalysisTokens(statement);
    const normalized = tokens.join(" ").toLowerCase().replace(/\s+/g, " ").trim();
    const statementNumber = statementIndex + 1;
    const pushIssue = (code: string, count: number, severity: QueryLzPracticeIssue["severity"], detail?: string) => {
      const rule = queryLzRule(code);
      issues.push({ ...rule, severity, count, statement: statementNumber, detail });
    };

    const selectAllTables = selectWildcardDetails(tokens);
    if (selectAllTables.length) {
      const heavyTables = selectAllTables.filter(
        (table) => table.toLowerCase().includes("resultados") || table.split(".").pop()?.toLowerCase().startsWith("s_"),
      );
      pushIssue(
        "LIMIT_SELECT_ALL",
        selectAllTables.length,
        "error",
        `Tablas detectadas: ${selectAllTables.slice(0, 4).join(", ")}.${heavyTables.length ? " Incluye tablas de resultados o datos crudos." : ""}`,
      );
    }
    if (/\bin\s*\(\s*(select|with)\b/i.test(normalized)) pushIssue("LIMIT_SELECT_IN", 1, "error");
    if (/\binsert\b/i.test(normalized) && /\bvalues\b/i.test(normalized) && /\bselect\b/i.test(normalized)) {
      pushIssue("LIMIT_INSERTS", 1, "error");
    }

    [
      ["LIMIT_JOINS", countContextualJoins(tokens)],
      ["LIMIT_UNIONS", countContextualUnions(tokens)],
      ["LIMIT_WITH", countContextualCtes(tokens)],
      ["LIMIT_CASE", normalized.match(/\bcase\b/g)?.length ?? 0],
    ].forEach(([code, rawCount]) => {
      const count = Number(rawCount);
      const rule = queryLzRule(String(code));
      if (count > rule.limit) pushIssue(String(code), count, "warning", `Conteo detectado: ${count}; límite recomendado: ${rule.limit}.`);
    });

    const caseBlocks = [...normalized.matchAll(/\bcase\b([\s\S]*?)\bend\b/gi)].map((match) => match[1]);
    const maxWhen = Math.max(0, ...caseBlocks.map((block) => block.match(/\bwhen\b/g)?.length ?? 0));
    const whenRule = queryLzRule("LIMIT_WHEN");
    if (maxWhen > whenRule.limit) {
      pushIssue("LIMIT_WHEN", maxWhen, "warning", `CASE más grande: ${maxWhen} WHEN; límite recomendado: ${whenRule.limit}.`);
    }
  });
  return issues;
}

function QueryLzQualityPanel({
  issues,
  compact = false,
}: {
  issues: QueryLzPracticeIssue[];
  compact?: boolean;
}) {
  const tr = useTr();
  const errors = issues.filter((issue) => issue.severity === "error").length;
  const warnings = issues.filter((issue) => issue.severity === "warning").length;
  const summaryLabel = formatQueryLzIssueSummary(errors, warnings);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span
          className={
            "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-bold " +
            (issues.length
              ? "border-amber-400/45 bg-amber-500/10 text-amber-700 dark:text-amber-200"
              : "border-emerald-400/45 bg-emerald-500/10 text-emerald-700 dark:text-emerald-200")
          }
        >
          {issues.length ? <ShieldAlert className="h-3.5 w-3.5" /> : <ShieldCheck className="h-3.5 w-3.5" />}
          {issues.length ? summaryLabel : tr("Sin malas prácticas detectadas", "No bad practices detected")}
        </span>
        <span className="rounded-lg border border-line bg-bg-input px-2.5 py-1 text-xs font-semibold text-ink-secondary">
          {QUERY_LZ_RULES.length} <T es={"reglas activas"} en={"active rules"} />
        </span>
      </div>
      {issues.length ? (
        <div className={compact ? "max-h-52 space-y-2 overflow-auto pr-1" : "space-y-2"}>
          {issues.map((issue, index) => (
            <div
              key={`${issue.code}-${issue.statement}-${index}`}
              className={
                "rounded-lg border p-3 " +
                (issue.severity === "error"
                  ? "border-rose-400/45 bg-rose-500/10"
                  : "border-amber-400/45 bg-amber-500/10")
              }
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-ink-muted">{issue.code}</span>
                    <span className="text-xs font-bold text-ink-primary">{issue.title}</span>
                  </div>
                  <p className="mt-1 text-xs text-ink-secondary">{issue.reason}</p>
                </div>
                <span className="shrink-0 rounded-md border border-line bg-bg-panel px-2 py-1 font-mono text-[10px] font-bold text-ink-secondary">
                  {issue.limit === 0 ? `${issue.count} detectado(s)` : `${issue.count}/${issue.limit}`}
                </span>
              </div>
              {issue.detail && <p className="mt-2 font-mono text-[10px] text-ink-muted">{issue.detail}</p>}
              <p className="mt-2 text-xs font-medium text-ink-primary">{issue.recommendation}</p>
              <p className="mt-1 text-[10px] uppercase tracking-wider text-ink-muted"><T es="Sentencia #" en="Statement #" />{issue.statement}</p>
            </div>
          ))}
        </div>
      ) : (
        <div className="rounded-lg border border-emerald-400/35 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-200">
          <T
            es="La consulta respeta los límites configurados para SELECT *, subconsultas, JOIN, UNION, WITH, CASE y WHEN."
            en="The query complies with the configured limits for SELECT *, subqueries, JOIN, UNION, WITH, CASE, and WHEN."
          />
        </div>
      )}
    </div>
  );
}

function QueryLzFullscreenAlertRail({ issues }: { issues: QueryLzPracticeIssue[] }) {
  const errors = issues.filter((issue) => issue.severity === "error").length;
  const warnings = issues.filter((issue) => issue.severity === "warning").length;
  const summaryLabel = formatQueryLzIssueSummary(errors, warnings);
  return (
    <aside className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-slate-200/80 bg-white/45 text-xs shadow-sm dark:border-slate-700/70 dark:bg-slate-950/30">
      <div className="shrink-0 border-b border-line/70 px-3 py-2">
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold text-ink-primary"><T es={"Reglas"} en={"Rules"} /></span>
          <span
            className={
              "rounded-md border px-1.5 py-0.5 font-mono text-[10px] " +
              (issues.length
                ? "border-amber-400/35 bg-amber-500/10 text-amber-700 dark:text-amber-200"
                : "border-emerald-400/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-200")
            }
          >
            {issues.length ? summaryLabel : "OK"}
          </span>
        </div>
        <div className="mt-1 text-[10px] text-ink-muted">{QUERY_LZ_RULES.length} <T es={"activas"} en={"active"} /></div>
      </div>
      <div className="min-h-0 flex-1 space-y-2 overflow-auto p-2">
        {issues.length ? (
          issues.map((issue, index) => (
            <div
              key={`${issue.code}-${issue.statement}-${index}`}
              className={
                "rounded-md border px-2 py-2 " +
                (issue.severity === "error"
                  ? "border-rose-300/60 bg-rose-50/60 dark:border-rose-500/25 dark:bg-rose-500/10"
                  : "border-amber-300/60 bg-amber-50/60 dark:border-amber-500/25 dark:bg-amber-500/10")
              }
            >
              <div className="flex items-start justify-between gap-2">
                <span className="min-w-0 truncate font-mono text-[10px] font-bold uppercase tracking-wide text-ink-muted">
                  {issue.code}
                </span>
                <span className="shrink-0 rounded border border-line/80 bg-bg-panel/80 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink-secondary">
                  {issue.limit === 0 ? issue.count : `${issue.count}/${issue.limit}`}
                </span>
              </div>
              <div className="mt-1 font-semibold leading-4 text-ink-primary">{issue.title}</div>
              <p className="mt-1 line-clamp-2 leading-4 text-ink-muted">{issue.recommendation}</p>
            </div>
          ))
        ) : (
          <div className="rounded-md border border-emerald-400/30 bg-emerald-500/10 px-2 py-2 text-emerald-700 dark:text-emerald-200">
            <T es={"Sin alertas activas."} en={"No active alerts."} />
          </div>
        )}
      </div>
    </aside>
  );
}

function QueryLzRunStatusPanel({
  states,
  status,
  running,
  streamError,
  activeStatementIndex,
  returnStatementIndex,
  onReturnStatementChange,
  compact = false,
}: {
  states: QueryLzStatementRunState[];
  status: ExecutionStatus | null;
  running: boolean;
  streamError: string | null;
  activeStatementIndex?: number | null;
  returnStatementIndex?: number | null;
  onReturnStatementChange?: (index: number) => void;
  compact?: boolean;
}) {
  const { language } = useLanguage();
  const tr = (es: string, en: string) => (language === "en" ? en : es);
  const completed = states.filter((item) => item.status === "success").length;
  const failed = states.filter((item) => item.status === "failed").length;
  const cancelled = states.filter((item) => item.status === "cancelled").length;
  const active = states.filter((item) => item.status === "running").length;
  const resultStatementCount = states.filter((item) => item.returnsRows).length;
  const cursorStatementIndex =
    activeStatementIndex ?? states.find((item) => item.active)?.index ?? null;
  const selectedReturnIndex =
    returnStatementIndex ?? states.find((item) => item.returning)?.index ?? null;
  const tone =
    cancelled > 0 || status === "cancelled"
      ? "border-amber-300/60 bg-amber-500/10 text-amber-700 dark:border-amber-400/35 dark:text-amber-100"
      : failed > 0 || status === "failed"
      ? "border-rose-300/60 bg-rose-500/10 text-rose-700 dark:border-rose-400/35 dark:text-rose-200"
      : running || active > 0
        ? "border-sky-300/60 bg-sky-500/10 text-sky-700 dark:border-sky-400/35 dark:text-sky-100"
        : completed > 0 || status === "success"
          ? "border-emerald-300/60 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/35 dark:text-emerald-100"
          : "border-line bg-bg-input text-ink-secondary";
  const statusText =
    cancelled > 0 || status === "cancelled"
      ? tr("Cancelado", "Cancelled")
      : failed > 0 || status === "failed"
      ? tr("Con fallos", "Failed")
      : running || active > 0
        ? tr("Ejecutando", "Running")
        : completed > 0 || status === "success"
          ? tr("Completado", "Completed")
          : tr("Listo para ejecutar", "Ready to run");
  const iconFor = (item: QueryLzStatementRunState) =>
    item.status === "success" ? (
      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
    ) : item.status === "failed" ? (
      <AlertTriangle className="h-3.5 w-3.5 text-rose-500" />
    ) : item.status === "cancelled" ? (
      <Square className="h-3.5 w-3.5 text-amber-500" />
    ) : item.status === "running" ? (
      <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-500" />
    ) : (
      <Clock className="h-3.5 w-3.5 text-ink-muted" />
    );

  return (
    <div className={`rounded-xl border p-3 ${tone}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-[10px] font-bold uppercase tracking-[0.16em] opacity-70">
            {tr("Ejecución SQL", "SQL run")}
          </div>
          <div className="mt-1 text-sm font-bold text-ink-primary">{statusText}</div>
          {cursorStatementIndex && !running && active === 0 && completed === 0 && failed === 0 && (
            <div className="mt-1 text-[11px] font-semibold text-ink-secondary">
              {tr("El botón ejecuta la consulta", "Run button executes statement")} #{cursorStatementIndex}
              {selectedReturnIndex ? tr(` · ${tr("retorno del nodo", "node output")} #${selectedReturnIndex}`, `· ${tr("retorno del nodo", "node output")} #${selectedReturnIndex}`) : ""}
            </div>
          )}
        </div>
        <span className="rounded-md border border-current/20 bg-white/40 px-2 py-1 text-xs font-bold dark:bg-black/20">
          {states.length ? `${completed}/${states.length} ${tr("ok", "ok")}` : tr("sin sentencias", "no statements")}
        </span>
      </div>
      {streamError && (
        <div className="mt-2 rounded-lg border border-amber-300/60 bg-amber-500/10 px-2 py-1.5 text-xs text-amber-700 dark:text-amber-200">
          {streamError}
        </div>
      )}
      {resultStatementCount > 1 && (
        <div className="mt-2 rounded-lg border border-amber-300/55 bg-amber-500/10 px-2 py-1.5 text-[11px] font-semibold text-amber-700 dark:text-amber-200">
          {tr(
            "Puedes probar cualquier consulta con el cursor. La estrella define cuál retorna al flujo.",
            "Run any statement with the cursor. The star defines the node output.",
          )}
        </div>
      )}
      {states.length > 0 && (
        <div className={`mt-3 space-y-1.5 overflow-auto pr-1 ${compact ? "max-h-48" : "max-h-64"}`}>
          {states.map((item) => (
            <div
              key={item.index}
              className={
                "rounded-lg border bg-bg-panel px-2.5 py-2 text-ink-primary shadow-sm " +
                (item.index === cursorStatementIndex
                  ? "border-emerald-400/70 ring-1 ring-emerald-400/30"
                  : item.index === selectedReturnIndex
                    ? "border-amber-400/70 ring-1 ring-amber-400/25"
                  : "border-line")
              }
            >
              <div className="flex min-w-0 items-center gap-2">
                {iconFor(item)}
                <span className="rounded-md border border-line bg-bg-input px-1.5 py-0.5 font-mono text-[10px] font-bold text-ink-muted">
                  {item.index}
                </span>
                {item.index === cursorStatementIndex && (
                  <span className="shrink-0 rounded-md border border-emerald-300/60 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-200">
                    {tr("cursor", "cursor")}
                  </span>
                )}
                {item.index === selectedReturnIndex && (
                  <span className="shrink-0 rounded-md border border-amber-300/70 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-200">
                    {tr("retorna", "returns")}
                  </span>
                )}
                <span className="shrink-0 rounded-md bg-bg-input px-1.5 py-0.5 font-mono text-[10px] font-bold text-ink-secondary">
                  {queryLzStatementVerb(item.statement)}
                </span>
                <span className="min-w-0 truncate font-mono text-[11px] text-ink-secondary">
                  {item.statement || `SQL #${item.index}`}
                </span>
                {item.returnsRows && onReturnStatementChange && (
                  <button
                    type="button"
                    className={
                      "ml-auto grid h-7 w-7 shrink-0 place-items-center rounded-md border transition " +
                      (item.index === selectedReturnIndex
                        ? "border-amber-300 bg-amber-500/15 text-amber-600 shadow-[0_0_12px_rgba(245,158,11,0.22)] dark:text-amber-200"
                        : "border-line bg-bg-input text-ink-muted hover:border-amber-300 hover:text-amber-600 dark:hover:text-amber-200")
                    }
                    onClick={() => onReturnStatementChange(item.index)}
                    title={tr("Usar esta sentencia como retorno del nodo", "Use this statement as node output")}
                    aria-label={tr("Usar esta sentencia como retorno del nodo", "Use this statement as node output")}
                  >
                    <Star className={`h-3.5 w-3.5 ${item.index === selectedReturnIndex ? "fill-current" : ""}`} />
                  </button>
                )}
              </div>
              {item.message && item.status !== "running" && (
                <div className="mt-1 truncate pl-12 text-[11px] text-ink-muted">{item.message}</div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function QueryLzOutputPanel({
  preview,
  loading,
  pending = false,
  error,
  executionId,
  onRefresh,
  compact = false,
  fill = false,
}: {
  preview: EtlPreview | null;
  loading: boolean;
  pending?: boolean;
  error: string | null;
  executionId?: number | null;
  onRefresh: (request?: QueryLzOutputLoadRequest) => void;
  compact?: boolean;
  fill?: boolean;
}) {
  const { language } = useLanguage();
  const tr = (es: string, en: string) => (language === "en" ? en : es);
  const columns = preview?.columns ?? [];
  const rows = preview?.rows ?? [];
  const totalRows = preview?.filtered_rows ?? preview?.total_rows ?? null;
  const [offset, setOffset] = useState(0);
  const [pageSize, setPageSize] = useState(QUERY_LZ_OUTPUT_PAGE_SIZE);
  const [columnOffset, setColumnOffset] = useState(0);
  const [columnPageSize, setColumnPageSize] = useState(QUERY_LZ_OUTPUT_COLUMN_PAGE_SIZE);
  const [globalFilter, setGlobalFilter] = useState("");
  const [columnFilters, setColumnFilters] = useState<PreviewColumnFilters>({});
  const [sort, setSort] = useState<PreviewSort>(null);
  useEffect(() => {
    setOffset(0);
    setColumnOffset(0);
    setGlobalFilter("");
    setColumnFilters({});
    setSort(null);
  }, [executionId]);
  const requestOutput = (request: QueryLzOutputLoadRequest = {}) => {
    onRefresh({
      offset: request.offset ?? offset,
      limit: request.limit ?? pageSize,
      columnOffset: request.columnOffset ?? columnOffset,
      columnLimit: request.columnLimit ?? columnPageSize,
      filters: request.filters ?? columnFilters,
      globalFilter: request.globalFilter ?? globalFilter,
      sort: request.sort === undefined ? sort : request.sort,
    });
  };
  const title = preview
    ? tr("Output listo", "Output ready")
    : loading
      ? tr("Cargando output", "Loading output")
      : pending
        ? tr("Esperando output", "Waiting for output")
        : tr("Sin output todavía", "No output yet");
  const availableColumns = preview?.available_columns ?? preview?.columns ?? [];
  const effectiveColumnOffset = preview?.column_offset ?? columnOffset;
  const effectiveColumnLimit = Math.max(
    1,
    preview?.column_limit ?? Math.min(columnPageSize, Math.max(1, availableColumns.length)),
  );
  const columnEnd = Math.min(
    availableColumns.length,
    effectiveColumnOffset + (preview?.columns.length ?? effectiveColumnLimit),
  );
  const canPageColumnsBack = effectiveColumnOffset > 0;
  const canPageColumnsForward = columnEnd < availableColumns.length;

  return (
    <div className={`rounded-xl border border-line bg-bg-panel p-3 text-ink-primary ${fill ? "flex h-full min-h-0 flex-col" : ""}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="grid h-7 w-7 place-items-center rounded-lg border border-sky-300/45 bg-sky-500/10 text-sky-700 dark:text-sky-200">
              <Table2 className="h-3.5 w-3.5" />
            </span>
            <div>
              <div className="text-sm font-bold">{title}</div>
              <div className="text-[11px] text-ink-muted">
                {preview
                  ? tr(`${compactQueryLzNumber(totalRows)} ${tr("fila(s)", "row(s)")} · ${columns.length} ${tr("columna(s)", "column(s)")}`, `${compactQueryLzNumber(totalRows)} ${tr("fila(s)", "row(s)")} ${columns.length} ${tr("columna(s)", "column(s)")}`)
                  : pending
                    ? tr("Dagflow mostrará el preview aquí cuando termine la consulta.", "Dagflow will show the preview here when the query finishes.")
                    : tr("Ejecuta una consulta SELECT/WITH para ver datos aquí.", "Run a SELECT/WITH statement to see data here.")}
              </div>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          {executionId && (
            <span className="rounded-md border border-line bg-bg-input px-2 py-1 font-mono text-[10px] font-bold text-ink-muted">
              #{executionId}
            </span>
          )}
          <button
            type="button"
            className="btn-secondary"
            disabled={loading}
            onClick={() => requestOutput()}
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
            {tr("Actualizar", "Refresh")}
          </button>
        </div>
      </div>

      {error && (
        <div className="mt-3 rounded-lg border border-amber-400/45 bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-200">
          {error}
        </div>
      )}

      {(loading || pending) && !preview && !error && (
        <div className={`mt-3 grid place-items-center rounded-lg border border-dashed border-line bg-bg-input/40 text-sm text-ink-muted ${fill ? "flex-1" : "min-h-28"}`}>
          <span className="inline-flex items-center gap-2">
            <Loader2 className="h-4 w-4 animate-spin" />
            {loading
              ? tr("Leyendo cache del resultado...", "Reading result cache...")
              : tr("Esperando a que termine la ejecución...", "Waiting for the run to finish...")}
          </span>
        </div>
      )}

      {!loading && !pending && !error && !preview && (
        <div className={`mt-3 rounded-lg border border-dashed border-line bg-bg-input/40 px-3 py-8 text-center text-sm text-ink-muted ${fill ? "flex flex-1 items-center justify-center" : ""}`}>
          {tr(
            "Cuando ejecutes una consulta con retorno, el preview aparecerá automáticamente aquí.",
            "When you run a returning statement, its preview will appear here automatically.",
          )}
        </div>
      )}

      {preview && (
        <div className={`mt-3 min-h-0 ${fill ? "flex flex-1 flex-col" : ""}`} data-testid="query-lz-output-table">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-muted">
            <span>
              {tr(
                "Todas las filas y columnas están disponibles mediante navegación.",
                "All rows and columns are available through navigation.",
              )}
            </span>
            <div className="flex flex-wrap items-center justify-end gap-2">
              {availableColumns.length > 0 && (
                <div
                  className="inline-flex h-8 items-center overflow-hidden rounded-md border border-line bg-bg-input"
                  data-testid="query-lz-column-navigation"
                >
                  <button
                    type="button"
                    className="grid h-full w-8 place-items-center text-ink-secondary transition hover:bg-bg-hover hover:text-ink-primary disabled:cursor-not-allowed disabled:opacity-40"
                    disabled={loading || !canPageColumnsBack}
                    onClick={() => {
                      const nextOffset = Math.max(0, effectiveColumnOffset - columnPageSize);
                      setColumnOffset(nextOffset);
                      requestOutput({ columnOffset: nextOffset, columnLimit: columnPageSize });
                    }}
                    aria-label={tr("Columnas anteriores", "Previous columns")}
                    title={tr("Columnas anteriores", "Previous columns")}
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </button>
                  <span className="min-w-[9rem] border-x border-line px-2 text-center font-mono text-[10px] font-semibold text-ink-secondary">
                    {tr("Columnas", "Columns")} {effectiveColumnOffset + 1}-{columnEnd} {tr("de", "of")} {availableColumns.length}
                  </span>
                  <button
                    type="button"
                    className="grid h-full w-8 place-items-center text-ink-secondary transition hover:bg-bg-hover hover:text-ink-primary disabled:cursor-not-allowed disabled:opacity-40"
                    disabled={loading || !canPageColumnsForward}
                    onClick={() => {
                      const nextOffset = effectiveColumnOffset + columnPageSize;
                      setColumnOffset(nextOffset);
                      requestOutput({ columnOffset: nextOffset, columnLimit: columnPageSize });
                    }}
                    aria-label={tr("Columnas siguientes", "Next columns")}
                    title={tr("Columnas siguientes", "Next columns")}
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                  <select
                    className="h-full border-0 bg-transparent px-2 text-[10px] font-semibold text-ink-secondary outline-none"
                    value={columnPageSize}
                    disabled={loading}
                    onChange={(event) => {
                      const nextColumnPageSize = Number(event.target.value);
                      setColumnPageSize(nextColumnPageSize);
                      setColumnOffset(0);
                      requestOutput({ columnOffset: 0, columnLimit: nextColumnPageSize });
                    }}
                    aria-label={tr("Columnas por bloque", "Columns per block")}
                    title={tr("Columnas por bloque", "Columns per block")}
                  >
                    {[20, QUERY_LZ_OUTPUT_COLUMN_PAGE_SIZE, 80, 120].map((size) => (
                      <option key={size} value={size}>{size}</option>
                    ))}
                  </select>
                </div>
              )}
              <label className="inline-flex items-center gap-2">
                <span className="font-semibold">{tr("Filas por página", "Rows per page")}</span>
                <select
                  className="input h-8 w-24 py-1 text-xs"
                  value={pageSize}
                  disabled={loading}
                  onChange={(event) => {
                    const nextPageSize = Number(event.target.value);
                    setPageSize(nextPageSize);
                    setOffset(0);
                    requestOutput({ offset: 0, limit: nextPageSize });
                  }}
                  aria-label={tr("Filas por página del output", "Output rows per page")}
                >
                  {[100, QUERY_LZ_OUTPUT_PAGE_SIZE, 500, 1000, 5000].map((size) => (
                    <option key={size} value={size}>{size}</option>
                  ))}
                </select>
              </label>
            </div>
          </div>
          <PreviewDataTable
            title={tr("Resultado de Query LZ", "Query LZ result")}
            subtitle={preview.path || preview.source}
            columns={columns}
            schema={preview.schema}
            rows={rows}
            sort={sort}
            onSort={(nextSort) => {
              setSort(nextSort);
              setOffset(0);
              requestOutput({ offset: 0, sort: nextSort });
            }}
            remote={{
              globalFilter,
              columnFilters,
              offset: preview.offset ?? offset,
              limit: preview.limit ?? pageSize,
              totalRows: preview.total_rows,
              filteredRows: preview.filtered_rows ?? null,
              hasMore: preview.has_more,
              globalFilterPlaceholder: tr(
                "Buscar en columnas visibles...",
                "Search visible columns...",
              ),
              loading,
              onGlobalFilterChange: (value) => {
                setGlobalFilter(value);
                setOffset(0);
                requestOutput({ offset: 0, globalFilter: value });
              },
              onColumnFilterChange: (column, value) => {
                const nextFilters = { ...columnFilters, [column]: value };
                setColumnFilters(nextFilters);
                setOffset(0);
                requestOutput({ offset: 0, filters: nextFilters });
              },
              onColumnFiltersChange: (filters) => {
                setColumnFilters(filters);
                setOffset(0);
                requestOutput({ offset: 0, filters });
              },
              onClearFilters: () => {
                setGlobalFilter("");
                setColumnFilters({});
                setOffset(0);
                requestOutput({ offset: 0, globalFilter: "", filters: {} });
              },
              onPage: (nextOffset) => {
                setOffset(nextOffset);
                requestOutput({ offset: nextOffset });
              },
            }}
            containerClassName={fill ? "min-h-0 flex-1" : ""}
            maxHeightClass={fill ? "min-h-0 flex-1" : compact ? "max-h-56" : "max-h-[32rem]"}
          />
        </div>
      )}
    </div>
  );
}

function QueryLzEditorOutputTabs({
  activeTab,
  onTabChange,
  historyCount,
  outputPreview,
  outputLoading,
}: {
  activeTab: QueryLzWorkspaceTab;
  onTabChange: (tab: QueryLzWorkspaceTab) => void;
  historyCount: number;
  outputPreview: EtlPreview | null;
  outputLoading: boolean;
}) {
  const { language } = useLanguage();
  const tr = (es: string, en: string) => (language === "en" ? en : es);
  const outputBadge =
    outputPreview?.filtered_rows ?? outputPreview?.total_rows ?? (outputLoading ? "..." : null);

  return (
    <div className="inline-flex rounded-lg border border-line bg-bg-input p-1">
      {(["editor", "history", "output"] as QueryLzWorkspaceTab[]).map((tab) => (
        <button
          key={tab}
          type="button"
          className={
            "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-bold transition " +
            (activeTab === tab
              ? "bg-bg-panel text-ink-primary shadow-sm"
              : "text-ink-muted hover:text-ink-primary")
          }
          onClick={() => onTabChange(tab)}
        >
          {tab === "editor" ? (
            <FileCode2 className="h-3.5 w-3.5" />
          ) : tab === "history" ? (
            <Clock className="h-3.5 w-3.5" />
          ) : (
            <Table2 className="h-3.5 w-3.5" />
          )}
          {tab === "editor" ? tr("Editor", "Editor") : tab === "history" ? tr("Historial", "History") : tr("Output", "Output")}
          {tab === "history" && historyCount > 0 && (
            <span className="ml-1 rounded border border-line bg-bg-panel px-1.5 py-0.5 font-mono text-[10px] text-ink-muted">
              {historyCount}
            </span>
          )}
          {tab === "output" && outputBadge !== null && outputBadge !== undefined && (
            <span className="ml-1 rounded border border-sky-300/45 bg-sky-500/10 px-1.5 py-0.5 font-mono text-[10px] text-sky-700 dark:text-sky-200">
              {typeof outputBadge === "number" ? compactQueryLzNumber(outputBadge) : outputBadge}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}

function queryLzHistoryStatusClasses(status?: ExecutionStatus | string | null) {
  if (status === "success") {
    return "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-500/35 dark:bg-emerald-500/10 dark:text-emerald-200";
  }
  if (status === "running" || status === "pending" || status === "queued") {
    return "border-sky-300 bg-sky-50 text-sky-700 dark:border-sky-500/35 dark:bg-sky-500/10 dark:text-sky-200";
  }
  if (status === "cancelled" || status === "skipped" || status === "paused") {
    return "border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-500/35 dark:bg-amber-500/10 dark:text-amber-200";
  }
  if (status === "failed") {
    return "border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-500/35 dark:bg-rose-500/10 dark:text-rose-200";
  }
  return "border-line bg-bg-input text-ink-secondary";
}

function queryLzHistoryStatusLabel(status: ExecutionStatus | string, tr: (es: string, en: string) => string) {
  const labels: Record<string, string> = {
    pending: tr("Pendiente", "Pending"),
    queued: tr("En cola", "Queued"),
    running: tr("Ejecutando", "Running"),
    success: tr("Exitosa", "Successful"),
    failed: tr("Fallida", "Failed"),
    cancelled: tr("Cancelada", "Cancelled"),
    paused: tr("Pausada", "Paused"),
    skipped: tr("Saltada", "Skipped"),
  };
  return labels[String(status)] ?? String(status);
}

function QueryLzHistoryPanel({
  history,
  loading,
  error,
  fill = false,
}: {
  history: QueryLzHistoryEntry[];
  loading: boolean;
  error?: string | null;
  fill?: boolean;
}) {
  const { language } = useLanguage();
  const tr = (es: string, en: string) => (language === "en" ? en : es);
  const [copiedExecutionId, setCopiedExecutionId] = useState<number | null>(null);
  const copySql = async (item: QueryLzHistoryEntry) => {
    const sql = String(item.query_sql ?? "").trim();
    if (!sql) return;
    await copyTextToClipboard(sql.endsWith("\n") ? sql : `${sql}\n`);
    setCopiedExecutionId(item.execution_id);
    window.setTimeout(() => setCopiedExecutionId((current) => (current === item.execution_id ? null : current)), 1400);
  };

  if (loading) {
    return (
      <div className={`flex items-center justify-center rounded-xl border border-line bg-bg-hover/25 ${fill ? "h-full min-h-[260px]" : "min-h-[220px]"}`}>
        <div className="flex items-center gap-3 text-sm font-semibold text-ink-secondary">
          <Loader2 className="h-5 w-5 animate-spin text-brand-500" />
          {tr("Leyendo historial de consultas...", "Reading query history...")}
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
        {error}
      </div>
    );
  }

  if (!history.length) {
    return (
      <div className={`flex items-center justify-center rounded-xl border border-dashed border-line bg-bg-hover/20 p-6 text-center text-sm text-ink-muted ${fill ? "h-full min-h-[260px]" : "min-h-[220px]"}`}>
        {tr("Aún no hay consultas lanzadas para este nodo.", "No launched queries for this node yet.")}
      </div>
    );
  }

  return (
    <div className={`overflow-auto rounded-xl border border-line bg-bg-panel ${fill ? "h-full" : "max-h-[420px]"}`}>
      <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 border-b border-line bg-bg-panel px-3 py-2">
        <div>
          <div className="text-sm font-bold text-ink-primary">{tr("Historial de consultas", "Query history")}</div>
          <div className="text-[11px] text-ink-muted">{tr("Últimas ejecuciones registradas para este nodo.", "Latest runs recorded for this node.")}</div>
        </div>
        <span className="rounded-full border border-line bg-bg-input px-2 py-0.5 text-[11px] font-semibold text-ink-muted">
          {history.length} {tr("registro(s)", "record(s)")}
        </span>
      </div>
      <div className="min-w-[760px]">
        <div className="grid grid-cols-[104px_88px_126px_78px_minmax(220px,1fr)_86px] items-center gap-2 border-b border-line bg-bg-hover/35 px-3 py-2 text-[10px] font-black uppercase text-ink-muted">
          <span>{tr("Estado", "Status")}</span>
          <span>Exec</span>
          <span>{tr("Fecha", "Date")}</span>
          <span>{tr("Tiempo", "Time")}</span>
          <span>{tr("Consulta", "Query")}</span>
          <span className="text-right">{tr("Acción", "Action")}</span>
        </div>
        {history.map((item) => {
          const sql = String(item.query_sql ?? "").trim();
          const sqlLine = sql ? sql.replace(/\s+/g, " ") : "";
          const copied = copiedExecutionId === item.execution_id;
          return (
            <div
              key={`${item.execution_id}-${item.attempt}`}
              className="grid grid-cols-[104px_88px_126px_78px_minmax(220px,1fr)_86px] items-center gap-2 border-b border-line/70 px-3 py-2 text-xs last:border-b-0 hover:bg-bg-hover/30"
            >
              <div className="min-w-0">
                <span className={`inline-flex max-w-full rounded-md border px-2 py-1 text-[11px] font-bold ${queryLzHistoryStatusClasses(item.status)}`}>
                  <span className="truncate">{queryLzHistoryStatusLabel(item.status, tr)}</span>
                </span>
              </div>
              <div className="min-w-0">
                <div className="truncate font-mono text-[11px] font-bold text-ink-secondary" title={`exec #${item.execution_id}`}>
                  #{item.execution_id}
                </div>
                {item.attempt > 1 && (
                  <div className="truncate text-[10px] font-semibold text-ink-muted">
                    {tr("intento", "attempt")} {item.attempt}
                  </div>
                )}
              </div>
              <div className="truncate text-[11px] text-ink-secondary" title={formatQueryLzHistoryDate(item.started_at ?? item.finished_at)}>
                {formatQueryLzHistoryDate(item.started_at ?? item.finished_at)}
              </div>
              <div className="truncate font-mono text-[11px] font-semibold text-ink-secondary">
                {formatQueryLzDuration(item.duration_ms)}
              </div>
              <div className="min-w-0">
                <div
                  className="truncate rounded-md border border-line bg-bg-input px-2 py-1 font-mono text-[11px] text-ink-primary"
                  title={sql || tr("SQL no disponible", "SQL unavailable")}
                >
                  {sqlLine || tr("SQL no disponible", "SQL unavailable")}
                </div>
                <div className="mt-1 flex min-w-0 gap-2 text-[10px] font-semibold text-ink-muted">
                  {typeof item.row_count === "number" && <span className="truncate">{compactQueryLzNumber(item.row_count)} {tr("fila(s)", "row(s)")}</span>}
                  {typeof item.cache_bytes === "number" && <span className="truncate">{formatQueryLzBytes(item.cache_bytes)}</span>}
                  {item.error_message && (
                    <span className="min-w-0 truncate text-rose-600 dark:text-rose-300" title={item.error_message}>
                      {item.error_message}
                    </span>
                  )}
                </div>
              </div>
              <button
                type="button"
                className="btn-secondary h-7 justify-center px-2 text-[11px]"
                disabled={!sql}
                onClick={() => void copySql(item)}
                title={copied ? tr("Query copiado", "Query copied") : tr("Copiar query", "Copy query")}
              >
                <Copy className="h-3.5 w-3.5" />
                {copied ? tr("Copiado", "Copied") : tr("Copiar", "Copy")}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function QueryLzExplainPanel({ result }: { result: QueryLzExplainResult | null }) {
  if (!result) {
    return (
      <div className="rounded-xl border border-dashed border-line bg-bg-hover/20 p-4 text-sm text-ink-muted">
        <T es={"Ejecuta EXPLAIN para ver peso estimado, scans, joins, tablas y plan por sentencia."} en={"Run EXPLAIN to see estimated weight, scans, joins, tables and plan by statement."} />
      </div>
    );
  }
  const totalBytes = result.statements.reduce((sum, item) => sum + (item.summary.estimated_bytes ?? 0), 0);
  const explained = result.statements.filter((item) => item.ok).length;
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <div className="rounded-lg border border-line bg-bg-input p-3">
          <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted"><T es="Sentencias" en="Statements" /></div>
          <div className="mt-1 text-lg font-bold text-ink-primary">{explained}/{result.statements.length}</div>
        </div>
        <div className="rounded-lg border border-line bg-bg-input p-3">
          <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted"><T es={"Peso estimado"} en={"Estimated weight"} /></div>
          <div className="mt-1 text-lg font-bold text-ink-primary">{formatQueryLzBytes(totalBytes)}</div>
        </div>
        <div className="rounded-lg border border-line bg-bg-input p-3">
          <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted"><T es={"Escaneos"} en={"Scans"} /></div>
          <div className="mt-1 text-lg font-bold text-ink-primary">
            {result.statements.reduce((sum, item) => sum + (item.summary.scan_count ?? 0), 0)}
          </div>
        </div>
        <div className="rounded-lg border border-line bg-bg-input p-3">
          <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted"><T es={"Se une"} en={"joins"} /></div>
          <div className="mt-1 text-lg font-bold text-ink-primary">
            {result.statements.reduce((sum, item) => sum + (item.summary.join_count ?? 0), 0)}
          </div>
        </div>
      </div>
      {result.statements.map((statement) => (
        <div key={statement.index} className="rounded-xl border border-line bg-bg-panel p-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-md border border-line bg-bg-input px-2 py-1 font-mono text-[10px] font-bold text-ink-muted">
                  #{statement.index}
                </span>
                <span
                  className={
                    "rounded-md border px-2 py-1 text-[10px] font-bold uppercase tracking-wider " +
                    (statement.ok
                      ? "border-emerald-400/45 bg-emerald-500/10 text-emerald-700 dark:text-emerald-200"
                      : statement.explainable
                        ? "border-rose-400/45 bg-rose-500/10 text-rose-700 dark:text-rose-200"
                        : "border-line bg-bg-input text-ink-muted")
                  }
                >
                  {statement.ok ? "Plan listo" : statement.explainable ? "Error de explain" : "No explicable"}
                </span>
              </div>
              <p className="mt-2 line-clamp-2 font-mono text-xs text-ink-secondary">{statement.statement}</p>
            </div>
            <div className="grid grid-cols-2 gap-1 text-right text-[10px] text-ink-muted">
              <span><T es={"Peso"} en={"Weight"} /></span><strong className="text-ink-primary">{formatQueryLzBytes(statement.summary.estimated_bytes)}</strong>
              <span><T es={"Filas"} en={"Rows"} /></span><strong className="text-ink-primary">{compactQueryLzNumber(statement.summary.estimated_rows)}</strong>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {([
              ["scans", statement.summary.scan_count],
              ["joins", statement.summary.join_count],
              ["exchange", statement.summary.exchange_count],
              ["agg", statement.summary.aggregate_count],
            ] as Array<[string, number | undefined]>).map(([label, value]) => (
              <span key={label} className="rounded-md border border-line bg-bg-input px-2 py-1 font-mono text-[10px] font-semibold text-ink-secondary">
                {label}: {Number(value ?? 0)}
              </span>
            ))}
            {(statement.summary.tables ?? []).slice(0, 6).map((table) => (
              <span key={table} className="rounded-md border border-sky-400/35 bg-sky-500/10 px-2 py-1 font-mono text-[10px] font-semibold text-sky-700 dark:text-sky-200">
                {table}
              </span>
            ))}
          </div>
          <p className="mt-2 text-xs text-ink-muted">{statement.message}</p>
          {statement.plan_lines.length > 0 && (
            <pre className="mt-3 max-h-72 overflow-auto rounded-lg border border-line bg-slate-950 p-3 font-mono text-[11px] leading-5 text-slate-200">
              {statement.plan_lines.join("\n")}
            </pre>
          )}
        </div>
      ))}
    </div>
  );
}

function QueryLzAssistantPanel({
  sql,
  connectionId,
  timeoutSeconds,
  tableReferences,
  activeTableReference,
  onSqlChange,
  defaultExpanded = false,
  variant = "inline",
}: {
  sql: string;
  connectionId: number;
  timeoutSeconds: number;
  tableReferences: QueryLzTableReference[];
  activeTableReference: QueryLzTableReference | null;
  onSqlChange: (value: string) => void;
  defaultExpanded?: boolean;
  variant?: "inline" | "rail";
}) {
  const { language } = useLanguage();
  const tr = (es: string, en: string) => (language === "en" ? en : es);
  const compact = variant === "rail";
  const fallbackTable = useMemo(() => firstQueryLzFromTable(sql), [sql]);
  const contextualTable = activeTableReference?.table ?? tableReferences[0]?.table ?? fallbackTable;
  const uniqueTables = useMemo(() => uniqueQueryLzTableReferences(tableReferences), [tableReferences]);
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [table, setTable] = useState(contextualTable);
  const [tableEdited, setTableEdited] = useState(false);
  const [manualTableOpen, setManualTableOpen] = useState(false);
  const [columnSearch, setColumnSearch] = useState("");
  const [selectedColumns, setSelectedColumns] = useState<string[]>([]);
  const [partitionColumn, setPartitionColumn] = useState("");
  const [partitionValue, setPartitionValue] = useState("");
  const [assistantMessage, setAssistantMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!tableEdited) setTable(contextualTable);
  }, [contextualTable, tableEdited]);

  const columnsQuery = useMutation({
    mutationFn: (tableName: string) =>
      IntegrationConnectionsApi.queryLzTableColumns(connectionId, {
        table: tableName,
        timeout_seconds: Math.max(1, Number(timeoutSeconds || 30) || 30),
      }),
    onSuccess: (result) => {
      setSelectedColumns(result.columns.map((column) => column.name));
      setAssistantMessage(null);
      setExpanded(true);
    },
    onError: (error: any) => {
      setAssistantMessage(queryLzErrorMessage(error, tr("No se pudieron leer las columnas.", "Could not read columns.")));
    },
  });

  const partitionsQuery = useMutation({
    mutationFn: (tableName: string) =>
      IntegrationConnectionsApi.queryLzTablePartitions(connectionId, {
        table: tableName,
        timeout_seconds: Math.max(1, Number(timeoutSeconds || 30) || 30),
        max_values: 120,
      }),
    onSuccess: (result) => {
      const firstColumn = result.partition_columns[0];
      const firstValue = firstColumn ? queryLzPartitionValues(firstColumn.values)[0] ?? "" : "";
      setPartitionColumn(firstColumn?.name ?? "");
      setPartitionValue(firstValue);
      setAssistantMessage(null);
      setExpanded(true);
    },
    onError: (error: any) => {
      setAssistantMessage(queryLzErrorMessage(error, tr("No se pudieron leer las particiones.", "Could not read partitions.")));
    },
  });

  const tableName = table.trim() || contextualTable.trim();
  const metadata =
    columnsQuery.data && columnsQuery.data.table.toLowerCase() === tableName.toLowerCase()
      ? columnsQuery.data
      : null;
  const partitionMetadata =
    partitionsQuery.data && partitionsQuery.data.table.toLowerCase() === tableName.toLowerCase()
      ? partitionsQuery.data
      : null;
  const columns = metadata?.columns ?? [];
  const partitionColumns = partitionMetadata?.partition_columns ?? [];
  const partitionSourceLabel = partitionMetadata?.source_statement
    ? partitionMetadata.source_statement
        .replace(/\s+(?:`[^`]+`|[A-Za-z_][\w$]*)(?:\.(?:`[^`]+`|[A-Za-z_][\w$]*)){0,2}\s*;?$/i, "")
        .trim()
    : null;
  const selectedSet = useMemo(() => new Set(selectedColumns), [selectedColumns]);
  const selectedInOrder = useMemo(
    () => columns.filter((column) => selectedSet.has(column.name)).map((column) => column.name),
    [columns, selectedSet],
  );
  const activePartitionColumn = partitionColumns.find((column) => column.name === partitionColumn) ?? partitionColumns[0] ?? null;
  const partitionValues = activePartitionColumn ? queryLzPartitionValues(activePartitionColumn.values) : [];
  const visibleColumns = columns.filter((column) => {
    const needle = columnSearch.trim().toLowerCase();
    if (!needle) return true;
    return `${column.name} ${column.type} ${column.comment ?? ""}`.toLowerCase().includes(needle);
  });
  const canLoadColumns = connectionId > 0 && tableName.length > 0 && !columnsQuery.isPending;
  const canLoadPartitions = connectionId > 0 && tableName.length > 0 && !partitionsQuery.isPending;
  const canApplyColumns = tableName.length > 0 && selectedInOrder.length > 0;
  const canApplyPartitionFilter = Boolean(partitionColumn && partitionValue);

  const loadColumns = () => {
    if (!canLoadColumns) return;
    columnsQuery.mutate(tableName);
  };
  const loadPartitions = () => {
    if (!canLoadPartitions) return;
    partitionsQuery.mutate(tableName);
  };
  const chooseReferenceTable = (reference: QueryLzTableReference) => {
    setTable(reference.table);
    setTableEdited(true);
    setManualTableOpen(false);
    setAssistantMessage(null);
  };
  const followCursorTable = () => {
    setTableEdited(false);
    setManualTableOpen(false);
    setTable(contextualTable);
    setAssistantMessage(null);
  };
  const toggleColumn = (column: string) => {
    setSelectedColumns((current) =>
      current.includes(column) ? current.filter((item) => item !== column) : [...current, column],
    );
  };
  const applySelect = () => {
    if (!canApplyColumns) return;
    onSqlChange(buildQueryLzSelectStatement(tableName, selectedInOrder));
  };
  const replaceWildcard = () => {
    if (!canApplyColumns) return;
    const replaced = replaceQueryLzWildcardSelect(sql, tableName, selectedInOrder);
    if (replaced) {
      onSqlChange(replaced);
      setAssistantMessage(null);
      return;
    }
    setAssistantMessage(tr("No encontré un SELECT * al inicio. Usa Insertar SELECT completo.", "I could not find a leading SELECT *. Use Insert full SELECT."));
  };
  const applyPartitionFilter = () => {
    if (!canApplyPartitionFilter) return;
    onSqlChange(addQueryLzPartitionFilter(sql, activeTableReference, partitionColumn, partitionValue));
  };

  return (
    <div className="rounded-xl border border-line bg-bg-panel shadow-sm">
      <div className={compact ? "flex items-start justify-between gap-2 px-3 py-3" : "flex flex-wrap items-start justify-between gap-3 px-3 py-3"}>
        <button
          type="button"
          className="min-w-0 flex-1 text-left"
          onClick={() => setExpanded((value) => !value)}
        >
          <div className="flex items-center gap-2">
            <span className="grid h-8 w-8 place-items-center rounded-lg border border-line bg-bg-input text-sky-700 dark:text-sky-200">
              <ListChecks className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <div className="text-sm font-bold text-ink-primary">{tr("Constructor SQL", "SQL builder")}</div>
              <p className="line-clamp-2 text-xs text-ink-muted">
                {tr("Columnas, tablas y filtros de partición desde metadata Impala.", "Columns, tables and partition filters from Impala metadata.")}
              </p>
            </div>
          </div>
        </button>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
          {activeTableReference && (
            <span className="rounded-md border border-line bg-bg-input px-2 py-1 font-mono text-[11px] font-semibold text-ink-secondary">
              L{activeTableReference.line}
            </span>
          )}
          <button type="button" className="btn-secondary" onClick={() => setExpanded((value) => !value)}>
            {expanded ? tr("Ocultar", "Hide") : tr("Abrir constructor", "Open builder")}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="space-y-3 border-t border-line px-3 py-3">
          <div className="rounded-lg border border-line bg-bg-input/45 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                  {tr("Tabla", "Table")}
                </div>
                <div className="mt-1 max-w-full truncate font-mono text-xs font-semibold text-ink-primary">
                  {tableName || tr("sin tabla detectada", "no table detected")}
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {tableEdited && (
                  <button type="button" className="btn-secondary" disabled={!contextualTable} onClick={followCursorTable}>
                    <Route className="h-4 w-4" />
                    {tr("Seguir cursor", "Follow cursor")}
                  </button>
                )}
                <button type="button" className="btn-secondary" onClick={() => setManualTableOpen((value) => !value)}>
                  {tr("Manual", "Manual")}
                </button>
              </div>
            </div>
            {uniqueTables.length > 0 && (
              <div className="mt-3 flex max-h-24 flex-wrap gap-1.5 overflow-auto pr-1">
                {uniqueTables.map((reference) => {
                    const selected = reference.table.toLowerCase() === tableName.toLowerCase();
                    const active = activeTableReference?.id === reference.id || activeTableReference?.table.toLowerCase() === reference.table.toLowerCase();
                    return (
                      <button
                        key={reference.id}
                        type="button"
                        className={
                          "max-w-full rounded-md border px-2 py-1.5 text-left transition " +
                          (selected
                            ? "border-sky-400 bg-sky-500/10 text-sky-800 dark:border-sky-400/45 dark:text-sky-100"
                            : "border-line bg-bg-panel text-ink-secondary hover:border-sky-300/70")
                        }
                        onClick={() => chooseReferenceTable(reference)}
                      >
                        <span className="flex max-w-full items-center gap-1.5">
                          <span className="rounded border border-current/20 px-1.5 py-0.5 text-[10px] font-bold uppercase">
                            {reference.clause}
                          </span>
                          <span className="truncate font-mono text-xs font-bold">{reference.table}</span>
                          {active && (
                            <span className="rounded border border-sky-300/60 bg-white/60 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700 dark:bg-sky-500/15 dark:text-sky-200">
                              L{reference.line}
                            </span>
                          )}
                        </span>
                      </button>
                    );
                  })}
              </div>
            )}
            {(manualTableOpen || uniqueTables.length === 0) && (
              <input
                className="input mt-3 font-mono"
                value={table}
                placeholder="zona.tabla_fuente"
                onChange={(event) => {
                  setTable(event.target.value);
                  setTableEdited(true);
                  setAssistantMessage(null);
                }}
              />
            )}
          </div>

          {!connectionId && (
            <div className="rounded-lg border border-amber-400/45 bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-200">
              {tr("Selecciona una conexión Impala ODBC antes de usar el asistente.", "Select an Impala ODBC connection before using the assistant.")}
            </div>
          )}
          {assistantMessage && (
            <div className="rounded-lg border border-amber-400/45 bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-200">
              {assistantMessage}
            </div>
          )}

          <div className="rounded-lg border border-line bg-bg-input/45 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                  {tr("Columnas", "Columns")}
                </div>
                <div className="mt-1 text-xs text-ink-muted">
                  {columns.length ? `${selectedInOrder.length}/${columns.length}` : tr("Para SELECT *.", "For SELECT *.")}
                </div>
              </div>
              <button type="button" className="btn-secondary" disabled={!canLoadColumns} onClick={loadColumns}>
                {columnsQuery.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
                {tr("Leer", "Read")}
              </button>
            </div>
            {columns.length > 0 && (
              <>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" className="btn-secondary" onClick={() => setSelectedColumns(columns.map((column) => column.name))}>
                    {tr("Todas", "All")}
                  </button>
                  <button type="button" className="btn-secondary" onClick={() => setSelectedColumns([])}>
                    {tr("Limpiar", "Clear")}
                  </button>
                </div>
                <div className="relative mt-3">
                  <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-ink-muted" />
                  <input
                    className="input pl-9"
                    value={columnSearch}
                    placeholder={tr("Buscar columna o tipo...", "Search column or type...")}
                    onChange={(event) => setColumnSearch(event.target.value)}
                  />
                </div>
                <div className={`mt-3 grid gap-2 overflow-auto pr-1 ${compact ? "max-h-44 grid-cols-1" : "max-h-56 grid-cols-1 md:grid-cols-2"}`}>
                  {visibleColumns.map((column: QueryLzTableColumn) => {
                    const selected = selectedSet.has(column.name);
                    return (
                      <button
                        key={column.name}
                        type="button"
                        className={
                          "flex min-w-0 items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left transition " +
                          (selected
                            ? "border-sky-400 bg-sky-500/10 text-sky-800 dark:border-sky-400/45 dark:text-sky-100"
                            : "border-line bg-bg-panel text-ink-secondary hover:border-sky-300/70")
                        }
                        onClick={() => toggleColumn(column.name)}
                      >
                        <span className="min-w-0">
                          <span className="block truncate font-mono text-xs font-bold">{column.name}</span>
                          <span className="block truncate text-[11px] text-ink-muted">{column.type || tr("tipo no reportado", "type not reported")}</span>
                        </span>
                        <span
                          className={
                            "grid h-5 w-5 shrink-0 place-items-center rounded-md border text-[10px] font-bold " +
                            (selected ? "border-sky-400 bg-sky-600 text-white" : "border-line bg-bg-panel text-ink-muted")
                          }
                        >
                          {selected ? "✓" : ""}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>

          <div className="rounded-lg border border-line bg-bg-input/45 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                  {tr("Partición", "Partition")}
                </div>
                <div className="mt-1 text-xs text-ink-muted">
                  {partitionMetadata
                    ? tr(`${partitionMetadata.row_count} ${tr("leídas", "read")}${partitionSourceLabel ? ` · ${partitionSourceLabel}` : ""}`, `${partitionMetadata.row_count} ${tr("leídas", "read")}${partitionSourceLabel ? ` · ${partitionSourceLabel}` : ""}`)
                    : "SHOW PARTITIONS / SHOW TABLE STATS"}
                </div>
              </div>
              <button type="button" className="btn-secondary" disabled={!canLoadPartitions} onClick={loadPartitions}>
                {partitionsQuery.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarDays className="h-4 w-4" />}
                {tr("Leer", "Read")}
              </button>
            </div>
            {partitionColumns.length > 0 && (
              <div className="mt-3 space-y-2">
                <div className={compact ? "space-y-2" : "grid grid-cols-2 gap-2"}>
                  <select
                    className="input"
                    value={partitionColumn}
                    onChange={(event) => {
                      const nextColumn = event.target.value;
                      const nextValues = queryLzPartitionValues(partitionColumns.find((column) => column.name === nextColumn)?.values ?? []);
                      setPartitionColumn(nextColumn);
                      setPartitionValue(nextValues[0] ?? "");
                    }}
                  >
                    {partitionColumns.map((column: QueryLzPartitionColumn) => (
                      <option key={column.name} value={column.name}>{column.name}</option>
                    ))}
                  </select>
                  <select
                    className="input"
                    value={partitionValue}
                    onChange={(event) => setPartitionValue(event.target.value)}
                  >
                    {partitionValues.map((value) => (
                      <option key={value} value={value}>{value}</option>
                    ))}
                  </select>
                </div>
                <button type="button" className="btn-secondary w-full justify-center" disabled={!canApplyPartitionFilter} onClick={applyPartitionFilter}>
                  <GitBranch className="h-4 w-4" />
                  {tr("Insertar filtro", "Insert filter")}
                </button>
              </div>
            )}
          </div>

          <div className={compact ? "grid gap-2" : "grid gap-2 md:grid-cols-3"}>
            <button type="button" className="btn-primary justify-center" disabled={!canApplyColumns} onClick={applySelect}>
              <Plus className="h-4 w-4" />
              SELECT
            </button>
            <button type="button" className="btn-secondary justify-center" disabled={!canApplyColumns} onClick={replaceWildcard}>
              <CheckSquare className="h-4 w-4" />
              {tr("Reemplazar *", "Replace *")}
            </button>
            <button type="button" className="btn-secondary justify-center" disabled={!sql.trim()} onClick={() => onSqlChange(addQueryLzLimit(sql, 100))}>
              <Hash className="h-4 w-4" />
              LIMIT 100
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function QueryLzSqlWorkbench({
  value,
  onChange,
  connectionId,
  timeoutSeconds,
  issues,
  explainResult,
  explainError,
  explaining,
  onExplain,
  canExplain,
  onExportSql,
	  onRun,
	  onRunBatch,
	  onRunScratchSql,
  onStop,
	  canRun,
	  canRunBatch,
  canStop,
  stopping,
  running,
  runStatus,
  statementStates,
  streamError,
  returnStatementIndex,
  onReturnStatementChange,
  workspaceTab,
  onWorkspaceTabChange,
  history,
  historyLoading,
  historyError,
  outputPreview,
  outputLoading,
  outputError,
  outputExecutionId,
  onRefreshOutput,
  fullscreen,
  onToggleFullscreen,
  onActiveStatementChange,
}: {
  value: string;
  onChange: (value: string) => void;
  connectionId: number;
  timeoutSeconds: number;
  issues: QueryLzPracticeIssue[];
  explainResult: QueryLzExplainResult | null;
  explainError: string | null;
  explaining: boolean;
  onExplain: () => void;
  canExplain: boolean;
  onExportSql: () => void;
	  onRun?: () => void;
	  onRunBatch?: () => void;
	  onRunScratchSql?: (sql: string, statementIndex?: number | null) => void;
  onStop?: () => void;
	  canRun?: boolean;
	  canRunBatch?: boolean;
  canStop?: boolean;
  stopping?: boolean;
  running?: boolean;
  runStatus?: ExecutionStatus | null;
  statementStates?: QueryLzStatementRunState[];
  streamError?: string | null;
  returnStatementIndex?: number | null;
  onReturnStatementChange?: (index: number) => void;
  workspaceTab: QueryLzWorkspaceTab;
  onWorkspaceTabChange: (tab: QueryLzWorkspaceTab) => void;
  history: QueryLzHistoryEntry[];
  historyLoading: boolean;
  historyError?: string | null;
  outputPreview: EtlPreview | null;
  outputLoading: boolean;
  outputError: string | null;
  outputExecutionId?: number | null;
  onRefreshOutput: (request?: QueryLzOutputLoadRequest) => void;
  fullscreen: boolean;
  onToggleFullscreen: () => void;
  onActiveStatementChange?: (statement: QueryLzStatementRange | null) => void;
}) {
  const tr = useTr();
  const { language } = useLanguage();
	  const hasSql = value.trim().length > 0;
	  const [cursor, setCursor] = useState(value.length);
	  const [tableContextMenu, setTableContextMenu] = useState<{
	    x: number;
	    y: number;
	    reference: QueryLzTableReference;
	    alternatives: QueryLzTableReference[];
		  } | null>(null);
	  const [tableContextMessage, setTableContextMessage] = useState<string | null>(null);
		  const [issuesDialogOpen, setIssuesDialogOpen] = useState(false);
		  const [footerExpanded, setFooterExpanded] = useState(false);
	  useEffect(() => {
	    if (cursor > value.length) setCursor(value.length);
	  }, [cursor, value.length]);
	  const tableReferences = useMemo(() => queryLzTableReferences(value), [value]);
	  const statementRanges = useMemo(() => splitSqlStatementsWithRanges(value), [value]);
	  const activeStatement = useMemo(() => activeQueryLzStatement(value, cursor), [cursor, value]);
	  const issueStatementIndexes = useMemo(
	    () => new Set(issues.map((issue) => issue.statement).filter((statement) => statement > 0)),
	    [issues],
	  );
	  const issueLineRanges = useMemo(
	    () =>
	      statementRanges
	        .filter((statement) => issueStatementIndexes.has(statement.index))
	        .map((statement) => queryLzStatementLineRange(value, statement))
	        .filter((range): range is { start: number; end: number } => Boolean(range)),
	    [issueStatementIndexes, statementRanges, value],
	  );
	  useEffect(() => {
	    onActiveStatementChange?.(activeStatement);
	  }, [activeStatement, onActiveStatementChange]);
  const runStates = statementStates ?? initialQueryLzStatementStates(value, returnStatementIndex);
  const outputPending = Boolean(running) || runStatus === "pending" || runStatus === "running";
  const selectedReturnIndex =
    returnStatementIndex ?? runStates.find((item) => item.returning)?.index ?? null;
  const runningStatementState = runStates.find((item) => item.status === "running") ?? null;
  const focusedStatement =
    statementRanges.find((item) => item.index === runningStatementState?.index) ?? activeStatement;
  const activeLineRange = queryLzStatementLineRange(value, focusedStatement);
  const activeReturnsRows = Boolean(activeStatement && queryLzStatementReturnsRows(activeStatement.statement));
  const issueErrors = issues.filter((issue) => issue.severity === "error").length;
  const issueWarnings = issues.filter((issue) => issue.severity === "warning").length;
	  const issueSummaryLabel = formatQueryLzIssueSummary(issueErrors, issueWarnings);
	  const completedStatements = runStates.filter((item) => item.status === "success").length;
	  const failedStatements = runStates.filter((item) => item.status === "failed").length;
  const cancelledStatements = runStates.filter((item) => item.status === "cancelled").length;
	  const failedStatementMessages = runStates
	    .filter((item) => item.status === "failed")
	    .map((item) =>
	      item.message
	        ? tr(`Consulta #${item.index}: ${item.message}`, `Statement #${item.index}: ${item.message}`)
	        : tr(`Consulta #${item.index} falló sin detalle adicional.`, `Statement #${item.index} failed without extra detail.`),
	    );
	  const footerErrors = Array.from(
	    new Set(
	      [
	        streamError,
	        outputError,
	        ...failedStatementMessages,
	        runStatus === "failed" && failedStatementMessages.length === 0
	          ? tr("La ejecución SQL falló. Revisa el historial para más contexto.", "The SQL run failed. Check history for more context.")
	          : null,
	      ]
	        .map((item) => String(item ?? "").trim())
	        .filter(Boolean),
	    ),
	  );
	  const footerHasErrors = footerErrors.length > 0;
	  useEffect(() => {
	    if (!footerHasErrors) setFooterExpanded(false);
	  }, [footerHasErrors]);
	  const failedStatementState = runStates.find((item) => item.status === "failed") ?? null;
	  const runStateTotal = runStates.reduce(
	    (total, item) => Math.max(total, item.total ?? 0, item.index ?? 0),
	    0,
	  );
  const progressTotal = Math.max(runStateTotal, statementRanges.length, completedStatements + failedStatements + cancelledStatements);
  const progressCounter = progressTotal ? `${completedStatements}/${progressTotal} OK` : "0/0 OK";
  const progressLabel = runningStatementState
    ? tr("Ejecutando", "Running")
    : cancelledStatements > 0 || runStatus === "cancelled"
      ? tr("Cancelado", "Cancelled")
    : failedStatements > 0 || runStatus === "failed"
      ? tr("Falló", "Failed")
      : completedStatements > 0 || runStatus === "success"
        ? tr("Completado", "Completed")
        : tr("Lote", "Batch");
	  const progressDetailLabel = runningStatementState
	    ? tr(`#${runningStatementState.index} en curso`, `#${runningStatementState.index} running`)
      : cancelledStatements > 0 || runStatus === "cancelled"
        ? tr("Ejecución detenida", "Run stopped")
	    : failedStatementState
	      ? tr(`#${failedStatementState.index} falló`, `#${failedStatementState.index} failed`)
	      : completedStatements > 0 || runStatus === "success"
	        ? tr(`${completedStatements} listas`, `${completedStatements} done`)
	        : tr("Sin ejecutar", "Not run");
	  const progressTone =
    cancelledStatements > 0 || runStatus === "cancelled"
      ? "border-amber-300/60 bg-amber-500/15 text-amber-100"
    : failedStatements > 0 || runStatus === "failed"
      ? "border-rose-300/50 bg-rose-500/15 text-rose-100"
      : runningStatementState
        ? "border-sky-300/60 bg-sky-500/15 text-sky-100"
        : completedStatements > 0 || runStatus === "success"
          ? "border-emerald-300/55 bg-emerald-500/15 text-emerald-100"
	          : "border-slate-700 bg-slate-900/80 text-slate-300";
	  const favoriteReturnLabel = selectedReturnIndex
	    ? tr(`Retorno #${selectedReturnIndex}`, `Return #${selectedReturnIndex}`)
	    : tr("Sin retorno", "No return");
	  const editorSidePanel = (
    <div className="relative">
	      <div
	        className="flex w-[6.35rem] flex-col items-stretch gap-1.5 rounded-lg border border-slate-700/80 bg-slate-950/85 p-1.5 text-slate-300 shadow-xl backdrop-blur"
	        data-testid="query-lz-editor-rail"
	      >
        <div className="border-b border-slate-700/75 pb-1 text-center text-[9px] font-bold uppercase tracking-[0.16em] text-slate-500">
          {tr("Acciones", "Actions")}
        </div>
	        <div className={`rounded-md border px-1.5 py-1 text-center ${progressTone}`}>
	          <div className="text-[9px] font-bold uppercase tracking-wide opacity-70">{progressLabel}</div>
	          <div className="font-mono text-[11px] font-bold">{progressCounter}</div>
	          <div className="mt-0.5 truncate text-[9px] font-semibold opacity-75">{progressDetailLabel}</div>
        </div>
		        <button
		          type="button"
		          className={
		            "grid h-12 place-items-center rounded-md border transition disabled:cursor-not-allowed disabled:opacity-55 " +
		            (activeStatement?.index === selectedReturnIndex
		              ? "border-yellow-300/85 bg-yellow-400/25 text-yellow-50 shadow-[0_0_16px_rgba(250,204,21,0.25)]"
		              : "border-yellow-300/35 bg-yellow-400/[0.06] text-yellow-100/70 hover:border-yellow-300/80 hover:bg-yellow-400/15 hover:text-yellow-50")
		          }
          disabled={!activeReturnsRows || !activeStatement || !onReturnStatementChange}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            if (activeStatement && activeReturnsRows) onReturnStatementChange?.(activeStatement.index);
          }}
	          title={tr(
	            `${favoriteReturnLabel}. Clic para usar la consulta del cursor como retorno cache.`,
	            `${favoriteReturnLabel}. Click to use the cursor statement as cached output.`,
	          )}
	          aria-label={tr(
	            `${favoriteReturnLabel}. Usar consulta del cursor como retorno cache`,
	            `${favoriteReturnLabel}. Use cursor statement as cached output`,
	          )}
	        >
	          <span className="flex flex-col items-center gap-0.5 leading-none">
	            <Star className={`h-4 w-4 ${activeStatement?.index === selectedReturnIndex ? "fill-current" : ""}`} />
	            <span className="font-mono text-[10px] font-black uppercase tracking-wide">
	              {selectedReturnIndex ? `RET #${selectedReturnIndex}` : "RET --"}
	            </span>
	          </span>
	        </button>
	        <button
	          type="button"
	          className={
		            "grid h-9 place-items-center rounded-md border transition " +
		            (issues.length
			              ? "border-brand-300/85 bg-brand-500/[0.24] text-brand-50 shadow-[0_0_18px_rgba(169,101,40,0.34)] hover:border-brand-100 hover:bg-brand-500/[0.32]"
			              : "border-emerald-400/75 bg-emerald-950/80 text-emerald-100 shadow-[0_0_14px_rgba(16,185,129,0.22)] hover:border-emerald-300 hover:bg-emerald-900")
		          }
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => setIssuesDialogOpen((open) => !open)}
          title={issues.length ? issueSummaryLabel : tr("Sin malas prácticas", "No practice issues")}
          aria-label={issues.length ? issueSummaryLabel : tr("Sin malas prácticas", "No practice issues")}
          data-testid="query-lz-issues-button"
        >
	          <div className="relative">
		            {issues.length ? <ShieldAlert className="h-[18px] w-[18px]" /> : <ShieldCheck className="h-[18px] w-[18px]" />}
	            {issues.length > 0 && (
	              <span className="absolute -right-2.5 -top-2.5 rounded-full border border-slate-950 bg-brand-200 px-1 font-mono text-[9px] font-bold text-slate-950">
	                {issues.length}
	              </span>
	            )}
          </div>
        </button>
      </div>
      {issuesDialogOpen && (
        <div
          className="absolute right-full top-0 mr-2 w-80 max-w-[calc(100vw-7rem)] rounded-lg border border-line bg-bg-panel p-3 text-xs text-ink-secondary shadow-2xl"
          data-testid="query-lz-issues-dialog"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="font-bold text-ink-primary">{tr("Malas prácticas", "Practice issues")}</div>
              <div className="mt-0.5 text-[10px] text-ink-muted">{issues.length ? issueSummaryLabel : tr("Sin alertas activas", "No active alerts")}</div>
            </div>
            <button
              type="button"
              className="grid h-6 w-6 place-items-center rounded-md border border-line bg-bg-input text-ink-muted hover:text-ink-primary"
              onClick={() => setIssuesDialogOpen(false)}
              aria-label={tr("Cerrar reglas", "Close rules")}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="mt-3 max-h-80 space-y-2 overflow-auto pr-1">
            {issues.length ? (
              issues.map((issue, index) => (
                <div
                  key={`${issue.code}-${issue.statement}-${index}`}
                  className={
                    "rounded-md border p-2 " +
                    (issue.severity === "error"
                      ? "border-rose-300/60 bg-rose-500/10"
                      : "border-amber-300/60 bg-amber-500/10")
                  }
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[10px] font-bold uppercase tracking-wide text-ink-muted">{issue.code}</span>
                    <span className="rounded border border-line bg-bg-input px-1.5 py-0.5 font-mono text-[10px]">
                      #{issue.statement}
                    </span>
                  </div>
                  <div className="mt-1 font-bold text-ink-primary">{issue.title}</div>
                  <p className="mt-1 leading-4">{issue.reason}</p>
                  <p className="mt-1 font-medium text-ink-primary">{issue.recommendation}</p>
                </div>
              ))
            ) : (
              <div className="rounded-md border border-emerald-300/50 bg-emerald-500/10 px-2 py-2 text-emerald-700 dark:text-emerald-200">
                {tr("La consulta respeta las reglas activas.", "The query respects the active rules.")}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
	  const footerTone =
	    footerHasErrors
	      ? "border-rose-300 bg-rose-50 text-rose-800 shadow-rose-950/5 dark:border-rose-400/35 dark:bg-rose-500/[0.12] dark:text-rose-100"
      : cancelledStatements > 0 || runStatus === "cancelled"
        ? "border-amber-300 bg-amber-50 text-amber-800 shadow-amber-950/5 dark:border-amber-400/35 dark:bg-amber-500/[0.12] dark:text-amber-100"
	      : outputPreview && runStatus === "success"
	        ? "border-emerald-300 bg-emerald-50 text-emerald-800 shadow-emerald-950/5 dark:border-emerald-400/35 dark:bg-emerald-500/[0.14] dark:text-emerald-100"
	        : running || runningStatementState || outputLoading
	          ? "border-sky-300 bg-sky-50 text-sky-800 shadow-sky-950/5 dark:border-sky-400/35 dark:bg-sky-500/[0.12] dark:text-sky-100"
	          : "border-slate-300 bg-slate-100 text-slate-700 shadow-slate-950/5 dark:border-slate-700/80 dark:bg-slate-950/55 dark:text-slate-300";
	  const footerIcon =
	    footerHasErrors ? (
	      <AlertTriangle className="h-4 w-4 shrink-0" />
    ) : cancelledStatements > 0 || runStatus === "cancelled" ? (
      <Square className="h-4 w-4 shrink-0" />
	    ) : outputPreview && runStatus === "success" ? (
      <CheckCircle2 className="h-4 w-4 shrink-0" />
    ) : running || runningStatementState || outputLoading ? (
      <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
    ) : (
	      <Terminal className="h-4 w-4 shrink-0" />
	    );
	  const footerMessage =
	    footerHasErrors
	      ? footerErrors.length > 1
	        ? tr(`${footerErrors.length} errores en la ejecución SQL.`, `${footerErrors.length} SQL run errors.`)
	        : footerErrors[0]
      : cancelledStatements > 0 || runStatus === "cancelled"
        ? tr("Ejecución SQL cancelada.", "SQL run cancelled.")
	      : outputPreview && runStatus === "success"
	      ? tr("Resultado listo. Puedes revisar los datos en Output.", "Result ready. You can inspect the data in Output.")
	      : outputLoading
	        ? tr("Preparando preview del resultado...", "Preparing result preview...")
        : runningStatementState
          ? tr(
              `Ejecutando consulta #${runningStatementState.index}. ${completedStatements}/${progressTotal} correctas.`,
              `Running statement #${runningStatementState.index}. ${completedStatements}/${progressTotal} successful.`,
            )
          : running
	            ? tr("Preparando ejecución SQL...", "Preparing SQL run...")
	            : completedStatements > 0 || runStatus === "success"
	              ? tr("Ejecución completada.", "Run completed.")
	              : tr("Ctrl+Enter ejecuta la consulta del cursor. Usa el botón de lote para ejecutar todo.", "Ctrl+Enter runs the cursor statement. Use the batch button to run everything.");
	  const editorFooter = (
	    <div
	      className={`rounded-lg border px-3 py-2 text-xs shadow-sm ${footerTone}`}
	      data-testid="query-lz-editor-footer"
	    >
	      <div className="flex min-h-[1.5rem] flex-wrap items-center justify-between gap-2">
	        <div className="flex min-w-0 flex-1 items-center gap-2">
	          {footerIcon}
	          <span className={`min-w-0 font-semibold ${footerExpanded ? "whitespace-normal break-words" : "truncate"}`}>
	            {footerMessage}
	          </span>
	        </div>
	        <div className="flex shrink-0 items-center gap-2">
	          {footerHasErrors && (
	            <button
	              type="button"
	              className="inline-flex items-center gap-1.5 rounded-md border border-current/30 bg-white/55 px-2 py-1 font-bold transition hover:bg-white/80 dark:bg-slate-950/35 dark:hover:bg-slate-900/60"
	              onClick={() => setFooterExpanded((expanded) => !expanded)}
	              aria-expanded={footerExpanded}
	              data-testid="query-lz-footer-toggle"
	            >
	              <ChevronDown className={`h-3.5 w-3.5 transition ${footerExpanded ? "rotate-180" : ""}`} />
	              {footerExpanded ? tr("Ocultar", "Hide") : tr("Detalles", "Details")}
	            </button>
	          )}
	          {outputPreview && runStatus === "success" && (
	            <button
	              type="button"
	              className="inline-flex items-center gap-1.5 rounded-md border border-emerald-300 bg-white/60 px-2 py-1 font-bold text-emerald-800 transition hover:bg-white/85 dark:border-emerald-300/45 dark:bg-emerald-400/10 dark:text-emerald-100 dark:hover:border-emerald-200 dark:hover:bg-emerald-400/20"
	              onClick={() => onWorkspaceTabChange("output")}
	            >
	              <Table2 className="h-3.5 w-3.5" />
	              {tr("Ver Output", "View Output")}
	            </button>
	          )}
	        </div>
	      </div>
	      {footerExpanded && footerHasErrors && (
	        <div className="mt-2 max-h-44 overflow-auto rounded-md border border-rose-200 bg-white/70 p-2 text-rose-900 dark:border-rose-400/25 dark:bg-slate-950/35 dark:text-rose-100">
	          <ul className="space-y-1.5">
	            {footerErrors.map((error, index) => (
	              <li key={`${error}-${index}`} className="flex gap-2 leading-5">
	                <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-current opacity-60" />
	                <span className="min-w-0 whitespace-pre-wrap break-words">{error}</span>
	              </li>
	            ))}
	          </ul>
	        </div>
	      )}
	    </div>
	  );
	  const tableColumnsMutation = useMutation({
    mutationFn: async (payload: { reference: QueryLzTableReference; mode: QueryLzColumnInsertionMode }) => {
      const { reference, mode } = payload;
      if (reference.clause === "CTE") {
        return {
          reference,
          mode,
          columns: (reference.cteColumns ?? []).map((name) => ({ name, type: "", comment: null })),
        };
      }
      const result = await IntegrationConnectionsApi.queryLzTableColumns(connectionId, {
        table: reference.table,
        timeout_seconds: Math.max(1, Number(timeoutSeconds || 30) || 30),
      });
      return { reference, mode, columns: result.columns };
    },
    onMutate: () => setTableContextMessage(null),
    onSuccess: ({ reference, mode, columns }) => {
      if (!columns.length) {
        setTableContextMessage(tr("La tabla no reportó columnas.", "The table did not report columns."));
        return;
      }
      onChange(
        mode === "typed"
          ? addQueryLzTypedColumnsToStatement(value, reference, columns)
          : addQueryLzColumnsToStatement(value, reference, columns.map((column) => column.name)),
      );
      setTableContextMenu(null);
    },
    onError: (error: any) => {
      setTableContextMessage(queryLzErrorMessage(error, tr("No se pudieron leer las columnas.", "Could not read columns.")));
    },
	  });
  const tablePartitionsMutation = useMutation({
    mutationFn: async (payload: { reference: QueryLzTableReference; sql: string }) => {
      const { reference } = payload;
      const result = await IntegrationConnectionsApi.queryLzTablePartitions(connectionId, {
        table: reference.table,
        timeout_seconds: Math.max(1, Number(timeoutSeconds || 30) || 30),
        max_values: 120,
      });
      return { ...payload, result };
    },
    onMutate: () => setTableContextMessage(null),
    onSuccess: ({ reference, sql, result }) => {
      const filters = queryLzPartitionFiltersFromColumns(result.partition_columns, { includeValues: false });
      if (!filters.length) {
        setTableContextMessage(
          tr(
            "No se detectaron columnas de partición para insertar.",
            "No partition columns were detected to insert.",
          ),
        );
        return;
      }
      onChange(addQueryLzPartitionFilters(sql, reference, filters));
      setTableContextMessage(
        result.source_statement
          ? tr(
              `Filtro creado desde ${result.source_statement}; completa los valores.`,
              `Filter created from ${result.source_statement}; fill in the values.`,
            )
          : null,
      );
      setTableContextMenu(null);
    },
    onError: (error: any) => {
      setTableContextMessage(queryLzErrorMessage(error, tr("No se pudieron detectar particiones.", "Could not detect partitions.")));
    },
  });
	  const pendingTableColumnsMode = tableColumnsMutation.variables?.mode ?? null;
		  useEffect(() => {
		    if (!tableContextMenu) return;
		    const close = () => {
		      setTableContextMenu(null);
		    };
	    const onKey = (event: globalThis.KeyboardEvent) => {
	      if (event.key === "Escape") close();
	    };
	    window.addEventListener("click", close);
	    window.addEventListener("resize", close);
	    window.addEventListener("keydown", onKey);
	    return () => {
	      window.removeEventListener("click", close);
	      window.removeEventListener("resize", close);
	      window.removeEventListener("keydown", onKey);
	    };
	  }, [tableContextMenu]);
	  useEffect(() => {
	    setTableContextMenu(null);
	  }, [value]);
	  const openTableContextMenu = (
	    event: globalThis.MouseEvent,
	    position: { line: number; column: number; cursor: number },
	  ) => {
	    const match = queryLzContextReferenceForMenu(value, tableReferences, position.line, position.column);
	    if (!match) {
	      setTableContextMenu(null);
	      return;
	    }
	    setCursor(position.cursor);
	    setTableContextMessage(null);
	    setTableContextMenu({
	      x: Math.min(event.clientX + 8, window.innerWidth - 300),
	      y: Math.min(event.clientY + 8, window.innerHeight - 260),
	      reference: match.reference,
	      alternatives: match.alternatives,
	    });
	  };
	  const statementForReference = (reference: QueryLzTableReference) =>
	    statementRanges.find((statement) => statement.index === reference.statement) ?? activeStatement;
	  const runContextLimit = (reference: QueryLzTableReference) => {
	    const statement = statementForReference(reference);
	    setTableContextMenu(null);
	    setTableContextMessage(null);
	    onRunScratchSql?.(queryLzScratchLimitSql(value, reference, 100), statement?.index ?? reference.statement);
	  };
	  const runContextShowTableStats = (reference: QueryLzTableReference) => {
	    setTableContextMenu(null);
	    setTableContextMessage(null);
	    onRunScratchSql?.(queryLzScratchShowTableStatsSql(reference), reference.statement);
	  };
	  const applyContextSqlChange = (nextSql: string) => {
	    onChange(nextSql);
	    setTableContextMessage(null);
    setTableContextMenu(null);
  };
  const tableActionButtonClass =
    "flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm font-semibold text-ink-secondary transition hover:bg-bg-hover hover:text-ink-primary disabled:cursor-not-allowed disabled:opacity-50";
  const contextReference = tableContextMenu?.reference ?? null;
  const contextReferenceIsCte = contextReference?.clause === "CTE";
  const contextHasCteColumns = Boolean(contextReferenceIsCte && contextReference?.cteColumns?.length);
  const contextColumnsDisabled =
    !contextReference ||
    tableColumnsMutation.isPending ||
    (contextReferenceIsCte ? !contextHasCteColumns : connectionId <= 0);
  const contextTypedColumnsDisabled =
    !contextReference || tableColumnsMutation.isPending || contextReferenceIsCte || connectionId <= 0;
  const contextPartitionDisabled =
    !contextReference || tablePartitionsMutation.isPending || contextReferenceIsCte || connectionId <= 0;
  const contextNeedsConnection = Boolean(contextReference && !contextReferenceIsCte && connectionId <= 0);
  const editorActions = (
    <>
      <button
        type="button"
        className="rounded border border-emerald-300/80 bg-emerald-400/20 p-1 text-emerald-100 shadow-[0_0_14px_rgba(52,211,153,0.48)] transition hover:border-emerald-100 hover:bg-emerald-400/30 hover:text-white hover:shadow-[0_0_24px_rgba(52,211,153,0.72)] disabled:cursor-not-allowed disabled:border-slate-700/80 disabled:bg-slate-900/70 disabled:text-slate-600 disabled:shadow-none"
        disabled={!canRun || running}
        onMouseDown={(event) => event.preventDefault()}
        onClick={onRun}
        title={
          activeStatement
            ? tr(`Ejecutar consulta del cursor (#${activeStatement.index})`, `Run Cursor Query (#${activeStatement.index})`)
            : tr("Ejecutar SQL", "Run SQL")
        }
        aria-label={
          activeStatement
            ? tr(`Ejecutar consulta del cursor número ${activeStatement.index}`, `Execute cursor query number ${activeStatement.index}`)
            : tr("Ejecutar SQL", "Run SQL")
        }
      >
        {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5 fill-current" />}
      </button>
	      <button
	        type="button"
	        className="rounded border border-brand-300/80 bg-brand-500/25 p-1 text-brand-100 shadow-[0_0_14px_rgba(169,101,40,0.42)] transition hover:border-brand-100 hover:bg-brand-500/35 hover:text-white hover:shadow-[0_0_22px_rgba(169,101,40,0.62)] disabled:cursor-not-allowed disabled:border-slate-700/80 disabled:bg-slate-900/70 disabled:text-slate-600 disabled:shadow-none"
        disabled={!canRunBatch || running}
        onMouseDown={(event) => event.preventDefault()}
        onClick={onRunBatch}
        title={tr("Ejecutar lote completo", "Run full batch")}
        aria-label={tr("Ejecutar lote completo", "Run full batch")}
        data-testid="query-lz-batch-run"
      >
	        {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ListChecks className="h-3.5 w-3.5" />}
	      </button>
      <button
        type="button"
        className="rounded border border-rose-300/85 bg-rose-500/20 p-1 text-rose-100 shadow-[0_0_14px_rgba(244,63,94,0.42)] transition hover:border-rose-100 hover:bg-rose-500/30 hover:text-white hover:shadow-[0_0_22px_rgba(244,63,94,0.62)] disabled:cursor-not-allowed disabled:border-slate-700/80 disabled:bg-slate-900/70 disabled:text-slate-600 disabled:shadow-none"
        disabled={!canStop || stopping}
        onMouseDown={(event) => event.preventDefault()}
        onClick={onStop}
        title={tr("Detener ejecución SQL", "Stop SQL run")}
        aria-label={tr("Detener ejecución SQL", "Stop SQL run")}
        data-testid="query-lz-stop-run"
      >
        {stopping ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Square className="h-3.5 w-3.5 fill-current" />}
      </button>
	      <button
		type="button"
	        className="rounded border border-sky-300/85 bg-sky-400/20 p-1 text-sky-100 shadow-[0_0_14px_rgba(56,189,248,0.5)] transition hover:border-sky-100 hover:bg-sky-400/30 hover:text-white hover:shadow-[0_0_24px_rgba(56,189,248,0.76)] disabled:cursor-not-allowed disabled:border-slate-700/80 disabled:bg-slate-900/70 disabled:text-slate-600 disabled:shadow-none"
	        disabled={!canExplain || explaining}
	        onMouseDown={(event) => event.preventDefault()}
	        onClick={onExplain}
	        title="Explain"
	        aria-label="Explain"
	      >
	        {explaining ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <BarChart3 className="h-3.5 w-3.5" />}
	      </button>
	      <button
	        type="button"
	        className="rounded border border-emerald-300/80 bg-emerald-400/20 p-1 text-emerald-100 shadow-[0_0_14px_rgba(52,211,153,0.48)] transition hover:border-emerald-100 hover:bg-emerald-400/30 hover:text-white hover:shadow-[0_0_24px_rgba(52,211,153,0.72)] disabled:cursor-not-allowed disabled:border-slate-700/80 disabled:bg-slate-900/70 disabled:text-slate-600 disabled:shadow-none"
	        disabled={!hasSql}
	        onMouseDown={(event) => event.preventDefault()}
	        onClick={onExportSql}
	        title={tr("Exportar a .sql", "Export to .sql")}
	        aria-label={tr("Exportar a .sql", "Export to .sql")}
	      >
	        <Download className="h-3.5 w-3.5" />
	      </button>
      <button
        type="button"
        className={
          fullscreen
            ? "rounded border border-brand-300/80 bg-brand-500 p-1 text-white shadow-[0_0_18px_rgba(169,101,40,0.55)] transition hover:bg-brand-600 hover:shadow-[0_0_24px_rgba(169,101,40,0.72)]"
            : "rounded border border-violet-300/80 bg-violet-400/20 p-1 text-violet-100 shadow-[0_0_14px_rgba(167,139,250,0.46)] transition hover:border-violet-100 hover:bg-violet-400/30 hover:text-white hover:shadow-[0_0_24px_rgba(167,139,250,0.72)]"
        }
        onMouseDown={(event) => event.preventDefault()}
        onClick={onToggleFullscreen}
        title={fullscreen ? "Salir de pantalla completa" : "Pantalla completa"}
        aria-label={fullscreen ? "Salir de pantalla completa" : "Pantalla completa"}
      >
        {fullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
      </button>
    </>
  );
  return (
    <div className={fullscreen ? "flex h-full min-h-0 flex-col" : "space-y-3"}>
      {!fullscreen && (
        <div>
          <label className="label"><T es={"Impala SQL"} en={"Impala SQL"} /></label>
          <p className="helper">
            <T es={"Valida buenas prácticas en vivo y usa EXPLAIN para estimar peso antes de ejecutar."} en={"Validate good practices live and use EXPLAIN to estimate weight before running."} />
          </p>
        </div>
      )}
      <div className={fullscreen ? "flex min-h-0 flex-1 flex-col gap-3 overflow-hidden" : "space-y-3"}>
        <div className={fullscreen ? "flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-hidden" : "min-h-0 space-y-3"}>
          <div className={fullscreen ? "flex min-h-0 flex-1 flex-col gap-2" : "space-y-2"}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <QueryLzEditorOutputTabs
                activeTab={workspaceTab}
                onTabChange={onWorkspaceTabChange}
                historyCount={history.length}
                outputPreview={outputPreview}
                outputLoading={outputLoading}
              />
            </div>
            {workspaceTab === "output" ? (
              <div className={fullscreen ? "min-h-0 flex-1" : ""}>
                <QueryLzOutputPanel
                  preview={outputPreview}
                  loading={outputLoading}
                  pending={outputPending && !outputLoading}
                  error={outputError}
                  executionId={outputExecutionId}
                  onRefresh={onRefreshOutput}
                  fill={fullscreen}
                />
              </div>
            ) : workspaceTab === "history" ? (
              <div className={fullscreen ? "min-h-0 flex-1" : ""}>
                <QueryLzHistoryPanel
                  history={history}
                  loading={historyLoading}
                  error={historyError}
                  fill={fullscreen}
                />
              </div>
            ) : (
              <SqlCodeEditor
                value={value}
                onChange={onChange}
                onCursorChange={setCursor}
                minHeightClass={fullscreen ? "min-h-0 flex-1" : "min-h-[260px]"}
                headerActions={editorActions}
	                tableReferences={tableReferences}
		                activeLineRange={activeLineRange}
		                warningLineRanges={issueLineRanges}
		                sidePanel={editorSidePanel}
	                onRunShortcut={onRun}
	                onTableContextMenu={openTableContextMenu}
	              />
            )}
            {workspaceTab === "editor" && editorFooter}
          </div>
          {tableContextMessage && (
            <div className="rounded-lg border border-amber-400/45 bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-200">
              {tableContextMessage}
            </div>
          )}
        </div>
        {!fullscreen && (
          <>
            <div className="space-y-3">
              {explainError && (
                <div className="mb-3 rounded-lg border border-rose-400/45 bg-rose-500/10 px-3 py-2 text-sm text-rose-700 dark:text-rose-200">
                  {explainError}
                </div>
              )}
              <QueryLzExplainPanel result={explainResult} />
            </div>
          </>
        )}
      </div>
      {tableContextMenu && (
	        <div
	          className="fixed z-[130] w-72 max-w-[calc(100vw-24px)] rounded-lg border border-line bg-bg-panel p-1.5 shadow-2xl"
	          style={{ left: tableContextMenu.x, top: tableContextMenu.y }}
	          data-query-lz-table-menu="true"
	          onClick={(event) => event.stopPropagation()}
	          onContextMenu={(event) => event.preventDefault()}
	        >
          <div className="border-b border-line px-2.5 py-2">
            <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.14em] text-ink-muted">
              <span className="rounded border border-brand-300/40 bg-brand-500/10 px-1.5 py-0.5">
                {tableContextMenu.reference.clause === "TABLE"
                  ? tr("TABLA", "TABLE")
                  : tableContextMenu.reference.clause}
              </span>
              L{tableContextMenu.reference.line}
            </div>
            <div className="mt-1 truncate font-mono text-xs font-bold text-ink-primary">
              {tableContextMenu.reference.table}
            </div>
            {tableContextMenu.alternatives.length > 1 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {tableContextMenu.alternatives.map((reference) => {
                  const selected = reference.id === tableContextMenu.reference.id;
                  return (
                    <button
                      key={reference.id}
                      type="button"
                      aria-label={tr(`Usar ${reference.table}`, `Use ${reference.table}`)}
                      className={
                        "max-w-full rounded-md border px-2 py-1 font-mono text-[10px] font-bold transition " +
                        (selected
                          ? "border-brand-300 bg-brand-500/15 text-ink-primary"
                          : "border-line bg-bg-input text-ink-secondary hover:border-brand-300/60 hover:text-ink-primary")
                      }
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() =>
                        setTableContextMenu((current) =>
                          current ? { ...current, reference } : current,
                        )
                      }
                    >
                      <span className="mr-1 uppercase opacity-70">{reference.clause}</span>
                      {reference.table}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          <button
            type="button"
            className={tableActionButtonClass}
            disabled={contextColumnsDisabled}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => tableColumnsMutation.mutate({ reference: tableContextMenu.reference, mode: "names" })}
          >
            {tableColumnsMutation.isPending && pendingTableColumnsMode === "names" ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Columns2 className="h-4 w-4" />
            )}
            {tr("Agregar columnas", "Add columns")}
          </button>
          <button
            type="button"
            className={tableActionButtonClass}
            disabled={contextTypedColumnsDisabled}
            title={
              tableContextMenu.reference.clause === "CTE"
                ? tr("Los CTEs no tienen tipos de metadata disponibles en el editor.", "CTEs do not have metadata types available in the editor.")
                : undefined
            }
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => tableColumnsMutation.mutate({ reference: tableContextMenu.reference, mode: "typed" })}
          >
            {tableColumnsMutation.isPending && pendingTableColumnsMode === "typed" ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <ListTree className="h-4 w-4" />
            )}
            {tr("Agregar columnas con tipo", "Add typed columns")}
          </button>
          <button
            type="button"
            className={tableActionButtonClass}
            disabled={contextPartitionDisabled}
            title={tr(
              "Detecta columnas reales con SHOW PARTITIONS y usa SHOW TABLE STATS como respaldo.",
              "Detects real columns with SHOW PARTITIONS and uses SHOW TABLE STATS as fallback.",
            )}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => tablePartitionsMutation.mutate({ reference: tableContextMenu.reference, sql: value })}
          >
            {tablePartitionsMutation.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <GitBranch className="h-4 w-4" />
            )}
            {tr("Agregar filtro partición", "Add partition filter")}
          </button>
	          <button
	            type="button"
	            className={tableActionButtonClass}
	            onMouseDown={(event) => event.preventDefault()}
	            disabled={!canRun || !onRunScratchSql || Boolean(running)}
	            onClick={() => runContextLimit(tableContextMenu.reference)}
	          >
	            <Hash className="h-4 w-4" />
	            {tr("Ejecutar limit 100", "Run limit 100")}
	          </button>
	          {tableContextMenu.reference.clause !== "CTE" && (
	            <button
	              type="button"
	              className={tableActionButtonClass}
	              onMouseDown={(event) => event.preventDefault()}
	              disabled={!canRun || !onRunScratchSql || Boolean(running)}
	              onClick={() => runContextShowTableStats(tableContextMenu.reference)}
	            >
	              <Table2 className="h-4 w-4" />
	              {tr("Ejecutar show table stats", "Run show table stats")}
	            </button>
	          )}
          {tableContextMenu.reference.clause === "CTE" && !tableContextMenu.reference.cteColumns?.length && (
            <div className="mx-2 mb-1 mt-1 rounded-md border border-amber-300/45 bg-amber-500/10 px-2 py-1.5 text-xs text-amber-700 dark:text-amber-200">
              {tr("No pude inferir columnas para este CTE.", "I could not infer columns for this CTE.")}
            </div>
          )}
          {contextNeedsConnection && (
            <div className="mx-2 mb-1 mt-1 rounded-md border border-amber-300/45 bg-amber-500/10 px-2 py-1.5 text-xs text-amber-700 dark:text-amber-200">
              {tr("Selecciona una conexión para leer metadata.", "Select a connection to read metadata.")}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
