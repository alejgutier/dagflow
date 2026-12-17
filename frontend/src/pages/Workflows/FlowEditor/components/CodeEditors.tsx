import { type ReactNode } from "react";

import { useTr } from "../../../../lib/i18n";
import { HighlightedCodeEditor, type EditorRevealRange } from "./HighlightedCodeEditor";

const PYTHON_KEYWORDS = new Set([
  "and",
  "as",
  "assert",
  "async",
  "await",
  "break",
  "class",
  "continue",
  "def",
  "del",
  "elif",
  "else",
  "except",
  "finally",
  "for",
  "from",
  "global",
  "if",
  "import",
  "in",
  "is",
  "lambda",
  "nonlocal",
  "not",
  "or",
  "pass",
  "raise",
  "return",
  "try",
  "while",
  "with",
  "yield",
]);
const PYTHON_CONSTANTS = new Set(["False", "None", "True"]);
const PYTHON_TOKEN_RE =
  /(#.*$|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/g;
const SQL_KEYWORDS = new Set([
  "ADD",
  "ALTER",
  "AND",
  "AS",
  "BETWEEN",
  "BY",
  "CASE",
  "CAST",
  "COMPUTE",
  "CREATE",
  "DATABASE",
  "DELETE",
  "DISTINCT",
  "DROP",
  "ELSE",
  "END",
  "EXISTS",
  "FALSE",
  "FROM",
  "FULL",
  "GROUP",
  "HAVING",
  "IF",
  "IN",
  "INCREMENTAL",
  "INNER",
  "INSERT",
  "INTO",
  "IS",
  "JOIN",
  "LEFT",
  "LIKE",
  "LIMIT",
  "NOT",
  "NULL",
  "ON",
  "OR",
  "ORDER",
  "OUTER",
  "OVER",
  "OVERWRITE",
  "PARTITION",
  "RIGHT",
  "SELECT",
  "SET",
  "STATS",
  "TABLE",
  "THEN",
  "TRUE",
  "TRUNCATE",
  "UNION",
  "UPDATE",
  "VALUES",
  "VIEW",
  "WHEN",
  "WHERE",
  "WITH",
]);
const SQL_FUNCTIONS = new Set([
  "AVG",
  "COALESCE",
  "COUNT",
  "COUNT_DISTINCT",
  "DATE_ADD",
  "DATE_SUB",
  "DATEDIFF",
  "FROM_UNIXTIME",
  "IFNULL",
  "MAX",
  "MIN",
  "NVL",
  "REGEXP_REPLACE",
  "ROUND",
  "ROW_NUMBER",
  "SUM",
  "TO_DATE",
]);
const SQL_TOKEN_RE =
  /(--.*$|'(?:''|[^'])*'|"(?:\\"|[^"])*"|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/g;
const JSON_TOKEN_RE =
  /("(?:\\.|[^"\\])*"(?=\s*:)|"(?:\\.|[^"\\])*"|\b(?:true|false|null)\b|-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b)/g;
const TEXT_LINE_COMMENT_PREFIX: Record<string, string> = {
  bash: "#",
  ini: ";",
  javascript: "//",
  jsx: "//",
  powershell: "#",
  shell: "#",
  toml: "#",
  tsx: "//",
  typescript: "//",
  yaml: "#",
  yml: "#",
};

export interface SqlEditorTableReference {
  id: string;
  line: number;
  startColumn: number;
  endColumn: number;
}

function renderPythonHighlightedLine(line: string): ReactNode {
  const pieces: ReactNode[] = [];
  let cursor = 0;
  line.replace(PYTHON_TOKEN_RE, (...args) => {
    const match = args[0] as string;
    const offset = args[args.length - 2] as number;
    if (offset > cursor) {
      pieces.push(<span key={`t-${offset}`}>{line.slice(cursor, offset)}</span>);
    }
    let className = "";
    if (match.startsWith("#")) className = "text-slate-500";
    else if (match.startsWith("\"") || match.startsWith("'")) className = "text-emerald-300";
    else if (/^\d/.test(match)) className = "text-orange-300";
    else if (PYTHON_CONSTANTS.has(match)) className = "text-sky-300";
    else if (PYTHON_KEYWORDS.has(match)) className = "text-fuchsia-300";
    pieces.push(
      <span key={`m-${offset}`} className={className}>
        {match}
      </span>,
    );
    cursor = offset + match.length;
    return match;
  });
  if (cursor < line.length) pieces.push(<span key="end">{line.slice(cursor)}</span>);
  return pieces.length ? pieces : "\u00A0";
}

function renderJsonHighlightedLine(line: string): ReactNode {
  const pieces: ReactNode[] = [];
  let cursor = 0;
  line.replace(JSON_TOKEN_RE, (...args) => {
    const match = args[0] as string;
    const offset = args[args.length - 2] as number;
    if (offset > cursor) pieces.push(<span key={`t-${offset}`}>{line.slice(cursor, offset)}</span>);
    const remainder = line.slice(offset + match.length);
    const className = match.startsWith('"')
      ? /^\s*:/.test(remainder)
        ? "text-cyan-300"
        : "text-emerald-300"
      : /^(true|false|null)$/.test(match)
        ? "text-fuchsia-300"
        : "text-amber-300";
    pieces.push(<span key={`m-${offset}`} className={className}>{match}</span>);
    cursor = offset + match.length;
    return match;
  });
  if (cursor < line.length) pieces.push(<span key="end">{line.slice(cursor)}</span>);
  return pieces.length ? pieces : "\u00A0";
}

function renderSqlHighlightedSegment(line: string, keyPrefix = ""): ReactNode[] {
  const pieces: ReactNode[] = [];
  let cursor = 0;
  line.replace(SQL_TOKEN_RE, (...args) => {
    const match = args[0] as string;
    const offset = args[args.length - 2] as number;
    if (offset > cursor) {
      pieces.push(<span key={`${keyPrefix}t-${offset}`}>{line.slice(cursor, offset)}</span>);
    }
    const upper = match.toUpperCase();
    let className = "";
    if (match.startsWith("--")) className = "text-slate-500 dark:text-slate-500";
    else if (match.startsWith("\"") || match.startsWith("'")) className = "text-emerald-500 dark:text-emerald-300";
    else if (/^\d/.test(match)) className = "text-amber-600 dark:text-amber-300";
    else if (SQL_FUNCTIONS.has(upper)) className = "text-fuchsia-600 dark:text-fuchsia-300";
    else if (SQL_KEYWORDS.has(upper)) className = "text-cyan-200 [text-shadow:0_0_10px_rgba(34,211,238,0.42)]";
    pieces.push(
      <span key={`${keyPrefix}m-${offset}`} className={className}>
        {match}
      </span>,
    );
    cursor = offset + match.length;
    return match;
  });
  if (cursor < line.length) pieces.push(<span key={`${keyPrefix}end`}>{line.slice(cursor)}</span>);
  return pieces;
}

function renderSqlHighlightedLine(
  line: string,
  lineNumber?: number,
  tableReferences: SqlEditorTableReference[] = [],
  tableActionsTitle = "Clic derecho para acciones de tabla",
): ReactNode {
  const ranges = tableReferences
    .filter((reference) => reference.line === lineNumber)
    .sort((left, right) => left.startColumn - right.startColumn);
  if (!ranges.length) {
    const highlighted = renderSqlHighlightedSegment(line);
    return highlighted.length ? highlighted : "\u00A0";
  }

  const pieces: ReactNode[] = [];
  let cursor = 0;
  ranges.forEach((reference, index) => {
    const start = Math.max(0, reference.startColumn - 1);
    const end = Math.max(start, reference.endColumn - 1);
    if (start > cursor) {
      pieces.push(...renderSqlHighlightedSegment(line.slice(cursor, start), `b-${index}-`));
    }
    const tableText = line.slice(start, end);
    pieces.push(
      <span
        key={`table-${reference.id}`}
        className="border-b border-dotted border-brand-300/45 text-slate-100 underline-offset-4 transition hover:border-brand-300/80"
        title={tableActionsTitle}
      >
        {tableText}
      </span>,
    );
    cursor = end;
  });
  if (cursor < line.length) pieces.push(...renderSqlHighlightedSegment(line.slice(cursor), "a-"));
  return pieces.length ? pieces : "\u00A0";
}

export function PythonCodeEditor(props: {
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
  minHeightClass?: string;
  showUndoRedo?: boolean;
  headerActions?: ReactNode;
  softWrap?: boolean;
  alwaysShowScrollbars?: boolean;
  revealRange?: EditorRevealRange;
  activeLineRange?: { start: number; end: number } | null;
}) {
  return (
    <HighlightedCodeEditor
      {...props}
      renderLine={renderPythonHighlightedLine}
      languageLabel="PYTHON"
      lineCommentPrefix="#"
      minHeightClass={props.minHeightClass ?? "min-h-[280px]"}
      showUndoRedo={props.showUndoRedo ?? true}
    />
  );
}

export function JsonCodeEditor(props: {
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
  minHeightClass?: string;
  showUndoRedo?: boolean;
  headerActions?: ReactNode;
  softWrap?: boolean;
  alwaysShowScrollbars?: boolean;
  revealRange?: EditorRevealRange;
  activeLineRange?: { start: number; end: number } | null;
}) {
  return (
    <HighlightedCodeEditor
      {...props}
      renderLine={renderJsonHighlightedLine}
      languageLabel="JSON"
      minHeightClass={props.minHeightClass ?? "min-h-[280px]"}
      showUndoRedo={props.showUndoRedo ?? true}
    />
  );
}

export function TextCodeEditor(props: {
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
  languageLabel?: string;
  minHeightClass?: string;
  showUndoRedo?: boolean;
  headerActions?: ReactNode;
  softWrap?: boolean;
  alwaysShowScrollbars?: boolean;
  revealRange?: EditorRevealRange;
  activeLineRange?: { start: number; end: number } | null;
}) {
  const { languageLabel = "TEXT", softWrap = true, ...editorProps } = props;
  return (
    <HighlightedCodeEditor
      {...editorProps}
      renderLine={(line) => line || "\u00A0"}
      languageLabel={languageLabel.toUpperCase()}
      lineCommentPrefix={TEXT_LINE_COMMENT_PREFIX[languageLabel.toLowerCase()]}
      softWrap={softWrap}
      minHeightClass={props.minHeightClass ?? "min-h-[280px]"}
      showUndoRedo={props.showUndoRedo ?? true}
    />
  );
}

export function SqlCodeEditor(props: {
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
  onCursorChange?: (cursor: number) => void;
  minHeightClass?: string;
  showUndoRedo?: boolean;
  headerActions?: ReactNode;
  tableReferences?: SqlEditorTableReference[];
  activeLineRange?: { start: number; end: number } | null;
  warningLineRanges?: Array<{ start: number; end: number }>;
  sidePanel?: ReactNode;
  onRunShortcut?: () => void;
  visualWrapColumn?: number;
  onTableContextMenu?: (
    event: globalThis.MouseEvent,
    position: { line: number; column: number; cursor: number },
  ) => void;
  onTableHover?: (
    event: globalThis.MouseEvent,
    position: { line: number; column: number; cursor: number },
  ) => void;
  onTableHoverLeave?: () => void;
  softWrap?: boolean;
  alwaysShowScrollbars?: boolean;
  revealRange?: EditorRevealRange;
}) {
  const tr = useTr();
  const {
    tableReferences = [],
    onTableContextMenu,
    onTableHover,
    onTableHoverLeave,
    softWrap = true,
    ...editorProps
  } = props;
  return (
    <HighlightedCodeEditor
      {...editorProps}
      renderLine={(line, lineNumber) => renderSqlHighlightedLine(
        line,
        lineNumber,
        tableReferences,
        tr("Clic derecho para acciones de tabla", "Right-click for table actions"),
      )}
      languageLabel="SQL"
      lineCommentPrefix="--"
      softWrap={softWrap}
      minHeightClass={props.minHeightClass ?? "min-h-[220px]"}
      showUndoRedo={props.showUndoRedo ?? true}
      onEditorContextMenu={onTableContextMenu}
      onEditorMouseMove={onTableHover}
      onEditorMouseLeave={onTableHoverLeave}
      markedRanges={tableReferences}
    />
  );
}
