import { T, useTr } from "../../../../lib/i18n";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Keyboard, Redo2, Undo2, X } from "lucide-react";
import { basicSetup } from "codemirror";
import {
  Annotation,
  Compartment,
  EditorState,
  type Extension,
  Prec,
  type TransactionSpec,
} from "@codemirror/state";
import {
  copyLineDown,
  copyLineUp,
  deleteLine,
  indentLess,
  indentMore,
  indentWithTab,
  isolateHistory,
  moveLineDown,
  moveLineUp,
  redo,
  undo,
} from "@codemirror/commands";
import {
  bracketMatching,
  HighlightStyle,
  indentOnInput,
  syntaxHighlighting,
} from "@codemirror/language";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { python } from "@codemirror/lang-python";
import { sql } from "@codemirror/lang-sql";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  keymap,
} from "@codemirror/view";
import { tags } from "@lezer/highlight";

import { CircuitBolt } from "../../../../components/CircuitBolt";
import {
  detectEditorPlatform,
  EDITOR_SHORTCUTS,
  editorLineColumn,
  toggleEditorLineComment,
} from "./codeEditorShortcuts";

const externalValueUpdate = Annotation.define<boolean>();

export function externalCodeUpdate(state: EditorState, value: string): TransactionSpec {
  return {
    changes: { from: 0, to: state.doc.length, insert: value },
    selection: { anchor: Math.min(state.selection.main.head, value.length) },
    // SQL context actions and other controlled replacements are one undoable
    // edit, isolated from typing before/after them. Do not echo them as input.
    annotations: [externalValueUpdate.of(true), isolateHistory.of("full")],
  };
}

const CODE_EDITOR_STYLE = {
  boxSizing: "border-box",
  tabSize: 4,
  fontFeatureSettings: "'liga' 0, 'calt' 0",
  fontKerning: "none",
  fontStyle: "normal",
  fontSynthesis: "none",
  fontWeight: 400,
  fontVariantLigatures: "none",
  fontFamily:
    "'SFMono-Regular', Menlo, Monaco, Consolas, 'Liberation Mono', monospace",
  fontSize: "13px",
  letterSpacing: "0px",
  lineHeight: "20px",
} as const;

type EditorPosition = { line: number; column: number; cursor: number };
export type EditorRevealRange = { line: number; column: number; length: number; text: string };

export interface HighlightedCodeEditorProps {
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
  renderLine: (line: string, lineNumber: number) => ReactNode;
  languageLabel?: string;
  hardWrapColumn?: number;
  minHeightClass?: string;
  showUndoRedo?: boolean;
  onCursorChange?: (cursor: number) => void;
  revealRange?: EditorRevealRange;
  headerActions?: ReactNode;
  softWrap?: boolean;
  alwaysShowScrollbars?: boolean;
  onEditorContextMenu?: (
    event: globalThis.MouseEvent,
    position: EditorPosition,
  ) => void;
  activeLineRange?: { start: number; end: number } | null;
  warningLineRanges?: Array<{ start: number; end: number }>;
  sidePanel?: ReactNode;
  onRunShortcut?: () => void;
  onEditorMouseMove?: (
    event: globalThis.MouseEvent,
    position: EditorPosition,
  ) => void;
  onEditorMouseLeave?: () => void;
  visualWrapColumn?: number;
  lineCommentPrefix?: string;
  markedRanges?: Array<{
    line: number;
    startColumn: number;
    endColumn: number;
  }>;
}

const DAGFLOW_HIGHLIGHT_STYLE = HighlightStyle.define([
  { tag: [tags.comment, tags.lineComment, tags.blockComment], color: "#64748b", fontStyle: "italic" },
  { tag: [tags.keyword, tags.controlKeyword, tags.definitionKeyword, tags.operatorKeyword], color: "#f0abfc" },
  { tag: [tags.bool, tags.null, tags.atom], color: "#7dd3fc" },
  { tag: [tags.number, tags.integer, tags.float], color: "#fdba74" },
  { tag: [tags.string, tags.special(tags.string), tags.regexp], color: "#6ee7b7" },
  { tag: [tags.propertyName, tags.attributeName, tags.labelName], color: "#67e8f9" },
  { tag: [tags.function(tags.variableName), tags.definition(tags.variableName)], color: "#93c5fd" },
  { tag: [tags.typeName, tags.className, tags.namespace], color: "#c4b5fd" },
  { tag: [tags.operator, tags.punctuation, tags.bracket], color: "#94a3b8" },
  { tag: [tags.invalid], color: "#fca5a5", textDecoration: "underline wavy" },
]);

function languageExtension(languageLabel: string): Extension {
  switch (languageLabel.trim().toLowerCase()) {
    case "python":
    case "py":
      return python();
    case "sql":
      return sql();
    case "json":
      return json();
    case "javascript":
    case "js":
      return javascript();
    case "jsx":
      return javascript({ jsx: true });
    case "typescript":
    case "ts":
      return javascript({ typescript: true });
    case "tsx":
      return javascript({ jsx: true, typescript: true });
    default:
      return [];
  }
}

function editorTheme(options: {
  alwaysShowScrollbars: boolean;
  sidePanel: boolean;
  visualWrapColumn?: number;
}): Extension {
  const contentRightPadding = options.sidePanel ? "7.15rem" : "0.75rem";
  return EditorView.theme({
    "&": {
      height: "100%",
      minHeight: "0",
      backgroundColor: "transparent",
      color: "#e2e8f0",
    },
    "&.cm-focused": { outline: "none" },
    ".cm-scroller": {
      overflow: options.alwaysShowScrollbars ? "scroll" : "auto",
      fontFamily: CODE_EDITOR_STYLE.fontFamily,
      fontSize: CODE_EDITOR_STYLE.fontSize,
      fontWeight: String(CODE_EDITOR_STYLE.fontWeight),
      fontStyle: CODE_EDITOR_STYLE.fontStyle,
      fontFeatureSettings: CODE_EDITOR_STYLE.fontFeatureSettings,
      fontVariantLigatures: CODE_EDITOR_STYLE.fontVariantLigatures,
      fontKerning: CODE_EDITOR_STYLE.fontKerning,
      letterSpacing: CODE_EDITOR_STYLE.letterSpacing,
      lineHeight: CODE_EDITOR_STYLE.lineHeight,
      scrollbarColor: "rgba(148, 163, 184, 0.42) transparent",
      scrollbarWidth: "thin",
    },
    ".cm-content": {
      minHeight: "100%",
      padding: "0",
      caretColor: "#cffafe",
    },
    ".cm-line": {
      paddingLeft: "0.75rem",
      paddingRight: contentRightPadding,
      ...(options.visualWrapColumn
        ? { maxWidth: `${options.visualWrapColumn}ch` }
        : {}),
    },
    ".cm-gutters": {
      backgroundColor: "rgba(2, 6, 23, 0.55)",
      color: "#475569",
      borderRight: "1px solid #1e293b",
    },
    ".cm-lineNumbers .cm-gutterElement": {
      minWidth: "6ch",
      padding: "0 0.75rem",
    },
    ".cm-activeLineGutter": {
      backgroundColor: "rgba(14, 165, 233, 0.07)",
      color: "#94a3b8",
    },
    ".cm-activeLine": { backgroundColor: "rgba(14, 165, 233, 0.045)" },
    ".cm-cursor, .cm-dropCursor": { borderLeftColor: "#cffafe" },
    "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground": {
      backgroundColor: "rgba(34, 211, 238, 0.28)",
    },
    ".cm-dagflow-warning-line": { backgroundColor: "rgba(245, 158, 11, 0.14)" },
    ".cm-dagflow-active-line": { backgroundColor: "rgba(56, 189, 248, 0.08)" },
    ".cm-dagflow-marked-range": {
      borderBottom: "1px dotted rgba(252, 211, 77, 0.65)",
      textUnderlineOffset: "4px",
    },
    ".cm-panels": { backgroundColor: "#0f172a", color: "#e2e8f0" },
    ".cm-tooltip": { backgroundColor: "#0f172a", border: "1px solid #475569", color: "#e2e8f0" },
    ".cm-tooltip-autocomplete > ul > li[aria-selected]": { backgroundColor: "#164e63", color: "white" },
  }, { dark: true });
}

function editorDecorations(
  warningLineRanges: Array<{ start: number; end: number }>,
  activeLineRange: { start: number; end: number } | null | undefined,
  markedRanges: Array<{ line: number; startColumn: number; endColumn: number }>,
): Extension {
  return EditorView.decorations.compute(["doc"], (state): DecorationSet => {
    const ranges: ReturnType<Decoration["range"]>[] = [];
    for (let lineNumber = 1; lineNumber <= state.doc.lines; lineNumber += 1) {
      const line = state.doc.line(lineNumber);
      const isWarning = warningLineRanges.some(
        (range) => lineNumber >= range.start && lineNumber <= range.end,
      );
      const isActive = Boolean(
        activeLineRange
          && lineNumber >= activeLineRange.start
          && lineNumber <= activeLineRange.end,
      );
      if (isWarning || isActive) {
        ranges.push(
          Decoration.line({
            attributes: {
              class: isWarning ? "cm-dagflow-warning-line" : "cm-dagflow-active-line",
            },
          }).range(line.from),
        );
      }
    }
    markedRanges.forEach((range) => {
      if (range.line < 1 || range.line > state.doc.lines) return;
      const line = state.doc.line(range.line);
      const from = line.from + Math.max(0, Math.min(line.length, range.startColumn - 1));
      const to = line.from + Math.max(0, Math.min(line.length, range.endColumn - 1));
      if (to <= from) return;
      ranges.push(
        Decoration.mark({ class: "cm-dagflow-marked-range" }).range(from, to),
      );
    });
    return Decoration.set(ranges, true);
  });
}

function hardWrapEditorText(value: string, column: number): string {
  if (!Number.isFinite(column) || column <= 0) return value;
  return value
    .split("\n")
    .flatMap((rawLine) => {
      const wrapped: string[] = [];
      let line = rawLine;
      while (line.length > column) {
        const beforeLimit = line.slice(0, column + 1);
        let breakAt = Math.max(
          beforeLimit.lastIndexOf(" "),
          beforeLimit.lastIndexOf("\t"),
        );
        if (breakAt < Math.floor(column * 0.55)) {
          const afterLimit = line.slice(column).search(/\s/);
          breakAt = afterLimit >= 0 && afterLimit <= 24 ? column + afterLimit : column;
        }
        wrapped.push(line.slice(0, breakAt).trimEnd());
        line = line.slice(breakAt).trimStart();
      }
      wrapped.push(line);
      return wrapped;
    })
    .join("\n");
}

export function HighlightedCodeEditor({
  value,
  disabled,
  onChange,
  renderLine,
  languageLabel = "CODE",
  hardWrapColumn,
  minHeightClass = "min-h-[280px]",
  showUndoRedo,
  onCursorChange,
  revealRange,
  headerActions,
  softWrap = true,
  alwaysShowScrollbars = false,
  onEditorContextMenu,
  activeLineRange,
  warningLineRanges = [],
  sidePanel,
  onRunShortcut,
  onEditorMouseMove,
  onEditorMouseLeave,
  visualWrapColumn,
  lineCommentPrefix,
  markedRanges = [],
}: HighlightedCodeEditorProps) {
  const tr = useTr();
  const editorHostRef = useRef<HTMLDivElement | null>(null);
  const editorViewRef = useRef<EditorView | null>(null);
  const configurationRef = useRef(new Compartment());
  const shortcutCloseRef = useRef<HTMLButtonElement | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [selection, setSelection] = useState({ start: 0, end: 0 });
  const callbacksRef = useRef({
    onChange,
    onCursorChange,
    onRunShortcut,
    onEditorContextMenu,
    onEditorMouseMove,
    onEditorMouseLeave,
    lineCommentPrefix,
    disabled: Boolean(disabled),
    hardWrapColumn,
  });
  callbacksRef.current = {
    onChange,
    onCursorChange,
    onRunShortcut,
    onEditorContextMenu,
    onEditorMouseMove,
    onEditorMouseLeave,
    lineCommentPrefix,
    disabled: Boolean(disabled),
    hardWrapColumn,
  };

  // `renderLine` remains part of the public component contract for callers
  // that still provide a legacy renderer. CodeMirror now owns both the text
  // and the syntax tree, so glyphs and caret can never drift apart.
  void renderLine;

  const lines = value.split("\n");
  const detectedPlatform = detectEditorPlatform(
    typeof navigator === "undefined"
      ? ""
      : ((navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform
        || navigator.platform
        || navigator.userAgent),
  );
  const platformLabel = detectedPlatform === "mac" ? "macOS" : "Windows / Linux";
  const availableShortcuts = EDITOR_SHORTCUTS.filter(
    (shortcut) => (!shortcut.requiresComment || Boolean(lineCommentPrefix))
      && (!shortcut.requiresRun || Boolean(onRunShortcut)),
  );
  const cursorPosition = editorLineColumn(value, selection.start);
  const warningLineRangesKey = warningLineRanges
    .map((range) => `${range.start}:${range.end}`)
    .join("|");
  const markedRangesKey = markedRanges
    .map((range) => `${range.line}:${range.startColumn}:${range.endColumn}`)
    .join("|");

  const closeShortcuts = () => {
    setShortcutsOpen(false);
    window.requestAnimationFrame(() => editorViewRef.current?.focus());
  };

  const runEditCommand = (command: "undo" | "redo") => {
    const view = editorViewRef.current;
    if (!view || disabled) return;
    (command === "undo" ? undo : redo)(view);
    view.focus();
  };

  const buildConfiguration = (): Extension[] => {
    const toggleConfiguredComment = (view: EditorView) => {
      const prefix = callbacksRef.current.lineCommentPrefix;
      if (!prefix || callbacksRef.current.disabled) return false;
      const currentValue = view.state.doc.toString();
      const currentSelection = view.state.selection.main;
      const edit = toggleEditorLineComment(
        currentValue,
        currentSelection.from,
        currentSelection.to,
        prefix,
      );
      view.dispatch({
        changes: { from: 0, to: currentValue.length, insert: edit.value },
        selection: { anchor: edit.selectionStart, head: edit.selectionEnd },
      });
      return true;
    };
    return [
      languageExtension(languageLabel),
      syntaxHighlighting(DAGFLOW_HIGHLIGHT_STYLE),
      bracketMatching(),
      indentOnInput(),
      editorTheme({
        alwaysShowScrollbars,
        sidePanel: Boolean(sidePanel),
        visualWrapColumn,
      }),
      softWrap ? EditorView.lineWrapping : [],
      EditorState.readOnly.of(Boolean(disabled)),
      EditorView.editable.of(!disabled),
      editorDecorations(warningLineRanges, activeLineRange, markedRanges),
      Prec.high(keymap.of([
        {
          key: "F1",
          run: () => {
            setShortcutsOpen(true);
            return true;
          },
        },
        {
          key: "Mod-Enter",
          run: () => {
            const run = callbacksRef.current.onRunShortcut;
            if (!run) return false;
            run();
            return true;
          },
        },
        { key: "Mod-/", run: toggleConfiguredComment },
        { key: "Alt-ArrowUp", run: moveLineUp },
        { key: "Alt-ArrowDown", run: moveLineDown },
        { key: "Shift-Alt-ArrowUp", run: copyLineUp },
        { key: "Shift-Alt-ArrowDown", run: copyLineDown },
        { key: "Shift-Mod-k", run: deleteLine },
        { key: "Mod-[", run: indentLess },
        { key: "Mod-]", run: indentMore },
        indentWithTab,
      ])),
    ];
  };

  useEffect(() => {
    const host = editorHostRef.current;
    if (!host) return;

    const pointerPosition = (event: globalThis.MouseEvent, view: EditorView): EditorPosition => {
      const cursor = view.posAtCoords({ x: event.clientX, y: event.clientY })
        ?? view.state.selection.main.head;
      const line = view.state.doc.lineAt(cursor);
      return { line: line.number, column: cursor - line.from + 1, cursor };
    };
    const view = new EditorView({
      parent: host,
      doc: value,
      extensions: [
        basicSetup,
        configurationRef.current.of(buildConfiguration()),
        EditorView.updateListener.of((update) => {
          if (update.transactions.some((transaction) => transaction.docChanged && !transaction.annotation(externalValueUpdate))) {
            callbacksRef.current.onChange(update.state.doc.toString());
          }
          if (update.docChanged || update.selectionSet) {
            const currentSelection = update.state.selection.main;
            setSelection({ start: currentSelection.from, end: currentSelection.to });
            callbacksRef.current.onCursorChange?.(currentSelection.head);
          }
        }),
        EditorView.domEventHandlers({
          contextmenu: (event, currentView) => {
            const callback = callbacksRef.current.onEditorContextMenu;
            if (!callback) return false;
            event.preventDefault();
            callback(event, pointerPosition(event, currentView));
            return true;
          },
          mousemove: (event, currentView) => {
            callbacksRef.current.onEditorMouseMove?.(
              event,
              pointerPosition(event, currentView),
            );
            return false;
          },
          mouseleave: () => {
            callbacksRef.current.onEditorMouseLeave?.();
            return false;
          },
          blur: (_event, currentView) => {
            const column = callbacksRef.current.hardWrapColumn;
            if (!column || callbacksRef.current.disabled) return false;
            const currentValue = currentView.state.doc.toString();
            const wrappedValue = hardWrapEditorText(currentValue, column);
            if (wrappedValue !== currentValue) {
              currentView.dispatch({
                changes: { from: 0, to: currentValue.length, insert: wrappedValue },
              });
            }
            return false;
          },
        }),
      ],
    });
    editorViewRef.current = view;
    return () => {
      editorViewRef.current = null;
      view.destroy();
    };
  }, []);

  useEffect(() => {
    const view = editorViewRef.current;
    if (!view) return;
    const currentValue = view.state.doc.toString();
    if (currentValue === value) return;
    view.dispatch(externalCodeUpdate(view.state, value));
  }, [value]);

  useEffect(() => {
    const view = editorViewRef.current;
    if (!view || !revealRange) return;
    const doc = view.state.doc;
    const line = doc.line(Math.min(revealRange.line, doc.lines));
    const from = Math.min(line.to, line.from + revealRange.column - 1);
    const to = Math.min(doc.length, from + revealRange.length);
    view.dispatch({
      selection: { anchor: from, head: doc.sliceString(from, Math.min(to, from + revealRange.text.length)) === revealRange.text ? to : from },
      effects: EditorView.scrollIntoView(from, { y: "center", x: "nearest" }),
    });
  }, [revealRange]);

  useEffect(() => {
    const view = editorViewRef.current;
    if (!view) return;
    view.dispatch({
      effects: configurationRef.current.reconfigure(buildConfiguration()),
    });
  }, [
    activeLineRange?.end,
    activeLineRange?.start,
    alwaysShowScrollbars,
    disabled,
    languageLabel,
    markedRangesKey,
    Boolean(sidePanel),
    softWrap,
    visualWrapColumn,
    warningLineRangesKey,
  ]);

  useEffect(() => {
    if (!shortcutsOpen) return;
    window.requestAnimationFrame(() => shortcutCloseRef.current?.focus());
    const closeOnEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      closeShortcuts();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [shortcutsOpen]);

  return (
    <div className={`relative ${minHeightClass} flex flex-col overflow-hidden rounded-lg border border-slate-700 bg-[#0f172a] shadow-inner ring-1 ring-white/5`}>
      <div className="flex h-8 shrink-0 items-center justify-between border-b border-slate-800 bg-slate-950/80 px-3 text-[11px] text-slate-400">
        <div className="flex items-center gap-2">
          <span className="flex h-5 w-5 items-center justify-center rounded-md border border-amber-500/30 bg-amber-500/10">
            <CircuitBolt className="h-3.5 w-3.5 text-[rgb(var(--color-accent-strong))]" tone="copper" />
          </span>
          <span className="font-mono font-semibold text-slate-300">{languageLabel.toLowerCase()} editor</span>
        </div>
        <div className="flex items-center gap-1.5">
          {headerActions}
          <button
            type="button"
            className="inline-flex items-center gap-1.5 rounded border border-slate-700 bg-slate-900 px-1.5 py-1 text-[10px] font-medium text-slate-400 transition hover:border-slate-600 hover:text-slate-100 focus:outline-none focus-visible:ring-1 focus-visible:ring-cyan-300/70"
            title={`Atajos de teclado · ${platformLabel}`}
            aria-label={tr("Ver atajos de teclado", "View keyboard shortcuts")}
            aria-haspopup="dialog"
            aria-expanded={shortcutsOpen}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => setShortcutsOpen(true)}
          >
            <Keyboard className="h-3.5 w-3.5" />
            <span><T es={"Atajos"} en={"Shortcuts"} /></span>
          </button>
          {showUndoRedo && (
            <>
              <button
                type="button"
                className="rounded border border-slate-700 bg-slate-900 p-1 text-slate-400 transition hover:border-slate-600 hover:text-slate-200"
                title={tr("Deshacer", "Undo")}
                aria-label={tr("Deshacer", "Undo")}
                onMouseDown={(event) => {
                  event.preventDefault();
                  runEditCommand("undo");
                }}
              >
                <Undo2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                className="rounded border border-slate-700 bg-slate-900 p-1 text-slate-400 transition hover:border-slate-600 hover:text-slate-200"
                title={tr("Rehacer", "Redo")}
                aria-label={tr("Rehacer", "Redo")}
                onMouseDown={(event) => {
                  event.preventDefault();
                  runEditCommand("redo");
                }}
              >
                <Redo2 className="h-3.5 w-3.5" />
              </button>
            </>
          )}
          <span className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wide text-slate-400">
            {visualWrapColumn ? `wrap ${visualWrapColumn}` : "wrap"}
          </span>
        </div>
      </div>
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {hardWrapColumn && (
          <div
            aria-hidden
            className="pointer-events-none absolute bottom-0 top-0 z-[1] w-px bg-slate-400/15 dark:bg-slate-500/20"
            style={{ left: `calc(6ch + 2.25rem + ${hardWrapColumn}ch)` }}
          />
        )}
        <div
          ref={editorHostRef}
          className={`absolute inset-0 z-10 min-h-0 ${disabled ? "cursor-not-allowed opacity-60" : ""}`}
          data-code-editor-engine="codemirror"
          data-scrollbars={alwaysShowScrollbars ? "always" : "auto"}
        />
        {sidePanel && (
          <div className="absolute right-2 top-2 z-20 pointer-events-auto">
            {sidePanel}
          </div>
        )}
      </div>
      {shortcutsOpen && (
        <div
          className="absolute inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-[2px]"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeShortcuts();
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="editor-shortcuts-title"
            className="flex max-h-full w-full max-w-[620px] flex-col overflow-hidden rounded-xl border border-slate-600 bg-slate-900 text-slate-100 shadow-2xl ring-1 ring-white/10"
          >
            <header className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-700 bg-slate-950/70 px-4 py-3">
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-cyan-400/25 bg-cyan-400/10 text-cyan-200">
                  <Keyboard className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <h3 id="editor-shortcuts-title" className="text-sm font-semibold text-slate-100">
                    <T es={"Atajos del editor"} en={"Editor shortcuts"} />
                  </h3>
                  <p className="mt-0.5 text-[10px] text-slate-400">
                    <T es={"Combinaciones disponibles para"} en={"Combinations available for"} /> {platformLabel} · {languageLabel}
                  </p>
                </div>
              </div>
              <button
                ref={shortcutCloseRef}
                type="button"
                className="rounded-md border border-slate-700 bg-slate-900 p-1.5 text-slate-400 transition hover:border-slate-500 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/70"
                aria-label={tr("Cerrar atajos de teclado", "Close keyboard shortcuts")}
                title={tr("Cerrar", "Close")}
                onClick={closeShortcuts}
              >
                <X className="h-4 w-4" />
              </button>
            </header>
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3 [scrollbar-color:rgba(148,163,184,0.42)_transparent] [scrollbar-width:thin]">
              {(["General", tr("Edición", "Edition"), tr("Líneas", "Lines")] as const).map((group) => {
                const groupShortcuts = availableShortcuts.filter((shortcut) => shortcut.group === group);
                if (!groupShortcuts.length) return null;
                return (
                  <div key={group}>
                    <div className="mb-1.5 text-[9px] font-semibold uppercase tracking-[0.18em] text-slate-500">
                      {group}
                    </div>
                    <div className="overflow-hidden rounded-lg border border-slate-700/80 bg-slate-950/35">
                      {groupShortcuts.map((shortcut, index) => (
                        <div
                          key={shortcut.id}
                          className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-3 py-2.5 ${index ? "border-t border-slate-800" : ""}`}
                        >
                          <div className="min-w-0">
                            <div className="text-[11px] font-medium text-slate-200">{shortcut.label}</div>
                            <div className="mt-0.5 text-[9px] leading-4 text-slate-500">{shortcut.description}</div>
                          </div>
                          <div className="flex max-w-[250px] flex-wrap justify-end gap-1.5">
                            {shortcut[detectedPlatform].map((combination, combinationIndex) => (
                              <span key={`${shortcut.id}-${combinationIndex}`} className="inline-flex items-center gap-0.5">
                                {combination.map((keyName, keyIndex) => (
                                  <span key={`${keyName}-${keyIndex}`} className="inline-flex items-center gap-0.5">
                                    {keyIndex > 0 ? <span className="text-[9px] text-slate-600">+</span> : null}
                                    <kbd className="min-w-6 rounded border border-slate-600 bg-slate-800 px-1.5 py-0.5 text-center font-mono text-[9px] text-slate-200 shadow-[0_1px_0_rgba(255,255,255,0.12)_inset,0_1px_0_rgba(0,0,0,0.5)]">
                                      {keyName}
                                    </kbd>
                                  </span>
                                ))}
                              </span>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
            <footer className="shrink-0 border-t border-slate-700 bg-slate-950/55 px-4 py-2 text-[9px] text-slate-500">
              <T es={"Los atajos se ajustan automáticamente al sistema operativo, al lenguaje y a las capacidades de esta pantalla."} en={"Shortcuts automatically adjust to the operating system, language, and capabilities of this screen."} />
            </footer>
          </section>
        </div>
      )}
      <div className="flex h-7 shrink-0 items-center justify-between border-t border-slate-800 bg-slate-950/80 px-3 font-mono text-[10px] text-slate-500">
        <span>{languageLabel} · Ln {cursorPosition.line}<T es={", col"} en={", cabbage"} /> {cursorPosition.column}</span>
        <span>
          {selection.end !== selection.start ? `${Math.abs(selection.end - selection.start)} seleccionados · ` : ""}
          {lines.length} {lines.length === 1 ? "linea" : "lineas"} · {value.length} <T es={"caracteres · UTF-8"} en={"characters · UTF-8"} />
        </span>
      </div>
    </div>
  );
}
