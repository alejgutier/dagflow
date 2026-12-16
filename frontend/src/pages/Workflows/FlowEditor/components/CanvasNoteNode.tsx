import { useTr } from "../../../../lib/i18n";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { type NodeProps, useReactFlow } from "@xyflow/react";
import { CheckCircle2, Link2, Minus, Plus, RotateCcw, Trash2 } from "lucide-react";

import { useTheme } from "../../../../hooks/useTheme";
import {
  CANVAS_NOTE_RESIZE_HANDLES,
  NOTE_FONT_SIZE_STEP,
  NOTE_FRAME_COLORS,
  NOTE_MAX_FONT_SIZE,
  NOTE_MIN_FONT_SIZE,
  NOTE_TEXT_COLORS,
  clampNoteFontSize,
  colorWithAlpha,
  normalizeNoteFrameColor,
  normalizeNoteTextColor,
  readableNoteTextColor,
  resizeCanvasNoteFromDrag,
  type CanvasNote,
  type CanvasNoteResizeHandle,
} from "../canvasNotes";

export function CanvasNoteNode({ data }: NodeProps) {
  const tr = useTr();
  const note = (data as any).note as CanvasNote;
  const readOnly = Boolean((data as any).readOnly);
  const onPatch = (data as any).onPatch as ((id: string, patch: Partial<CanvasNote>) => void) | undefined;
  const onDelete = (data as any).onDelete as ((id: string) => void) | undefined;
  const { getZoom } = useReactFlow();
  const { theme } = useTheme();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [draftText, setDraftText] = useState(note.text);
  const isEditingTextRef = useRef(false);
  const selectionRef = useRef<{
    start: number;
    end: number;
    direction: "forward" | "backward" | "none";
  } | null>(null);
  const frameColor = normalizeNoteFrameColor(note.background);
  const storedTextColor = normalizeNoteTextColor(note.textColor);
  const textColor = readableNoteTextColor(storedTextColor, theme);
  const selected = Boolean(note.selected);
  const resolved = note.status === "resolved";
  const linked = Boolean(note.targetType && note.targetId);
  const canDecreaseFontSize = note.fontSize > NOTE_MIN_FONT_SIZE;
  const canIncreaseFontSize = note.fontSize < NOTE_MAX_FONT_SIZE;
  const softFrameColor = colorWithAlpha(frameColor, selected ? 0.95 : 0.58);
  const frameGlow = colorWithAlpha(frameColor, selected ? 0.18 : 0.12);
  const noteLineHeight = Math.max(16, Math.round(note.fontSize * 1.22));
  const commentHeight = Math.min(
    Math.max(28, note.height - 24),
    Math.max(36, noteLineHeight * 3),
  );
  const selectNote = useCallback(
    (event?: ReactPointerEvent<HTMLElement>) => {
      if (readOnly) return;
      event?.stopPropagation();
      onPatch?.(note.id, { selected: true });
    },
    [note.id, onPatch, readOnly],
  );
  const rememberSelection = useCallback((target: HTMLTextAreaElement) => {
    selectionRef.current = {
      start: target.selectionStart,
      end: target.selectionEnd,
      direction: target.selectionDirection,
    };
  }, []);
  const commitTextChange = useCallback(
    (nextText: string) => {
      setDraftText(nextText);
      onPatch?.(note.id, { text: nextText });
    },
    [note.id, onPatch],
  );
  const changeFontSize = useCallback(
    (delta: number) => {
      if (readOnly) return;
      const nextFontSize = clampNoteFontSize(note.fontSize + delta, note.fontSize);
      if (nextFontSize === note.fontSize) return;
      onPatch?.(note.id, { fontSize: nextFontSize });
    },
    [note.fontSize, note.id, onPatch, readOnly],
  );
  useEffect(() => {
    if (readOnly || !selected || note.text.trim()) return;
    const timeout = window.setTimeout(() => textareaRef.current?.focus(), 0);
    return () => window.clearTimeout(timeout);
  }, [note.id, note.text, readOnly, selected]);
  useEffect(() => {
    const textarea = textareaRef.current;
    const editingThisNote = isEditingTextRef.current && document.activeElement === textarea;
    if (editingThisNote) return;
    setDraftText(note.text);
  }, [note.id, note.text]);
  useLayoutEffect(() => {
    const textarea = textareaRef.current;
    const selection = selectionRef.current;
    if (!textarea || document.activeElement !== textarea || !selection) return;
    const nextStart = Math.min(selection.start, textarea.value.length);
    const nextEnd = Math.min(selection.end, textarea.value.length);
    textarea.setSelectionRange(nextStart, nextEnd, selection.direction);
  }, [draftText, note.text]);
  const startResize = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>, handle: CanvasNoteResizeHandle) => {
      if (readOnly) return;
      event.preventDefault();
      event.stopPropagation();
      onPatch?.(note.id, { selected: true });
      const zoom = Math.max(0.1, getZoom());
      const start = {
        clientX: event.clientX,
        clientY: event.clientY,
        position: { ...note.position },
        width: note.width,
        height: note.height,
      };
      const onMove = (moveEvent: PointerEvent) => {
        moveEvent.preventDefault();
        const dx = (moveEvent.clientX - start.clientX) / zoom;
        const dy = (moveEvent.clientY - start.clientY) / zoom;
        onPatch?.(note.id, resizeCanvasNoteFromDrag(handle, start, dx, dy));
      };
      const onEnd = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onEnd);
        window.removeEventListener("pointercancel", onEnd);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onEnd);
      window.addEventListener("pointercancel", onEnd);
    },
    [getZoom, note.height, note.id, note.position, note.width, onPatch, readOnly],
  );

  return (
    <div
      className={
        "canvas-note-frame pointer-events-none relative h-full w-full overflow-visible rounded-[3px] border-2 transition-colors " +
        (resolved ? "opacity-75 " : "")
      }
      style={{
        backgroundColor: colorWithAlpha(frameColor, selected ? 0.045 : 0.025),
        borderColor: softFrameColor,
        color: textColor,
        width: note.width,
        height: note.height,
        boxShadow: selected
          ? `inset 0 0 0 1px ${softFrameColor}, 0 0 0 2px ${frameGlow}`
          : `inset 0 0 0 1px ${colorWithAlpha(frameColor, 0.24)}`,
        visibility: "visible",
      }}
    >
      {!readOnly && (
        <div className="pointer-events-none absolute inset-0 z-10">
          {[
            "left-0 top-0 h-3 w-full cursor-grab active:cursor-grabbing",
            "bottom-0 left-0 h-3 w-full cursor-grab active:cursor-grabbing",
            "left-0 top-0 h-full w-3 cursor-grab active:cursor-grabbing",
            "right-0 top-0 h-full w-3 cursor-grab active:cursor-grabbing",
          ].map((className, index) => (
            <button
              key={index}
              type="button"
              tabIndex={-1}
              aria-label={tr("Mover recuadro", "Move box")}
              title={tr("Mover recuadro", "Move box")}
              className={`canvas-note-grip canvas-note-drag-edge pointer-events-auto absolute bg-transparent ${className}`}
              onPointerDown={() => onPatch?.(note.id, { selected: true })}
            />
          ))}
        </div>
      )}
      {selected && !readOnly && (
        <div className="nodrag nopan pointer-events-none absolute inset-0 z-30">
          {CANVAS_NOTE_RESIZE_HANDLES.map((handle) => (
            <button
              type="button"
              key={handle.id}
              tabIndex={-1}
              aria-label={handle.label}
              title={handle.label}
              className={`canvas-note-resize-handle pointer-events-auto absolute border-2 bg-bg-panel/95 shadow-sm transition hover:scale-110 ${handle.className}`}
              style={{
                borderColor: frameColor,
                boxShadow: `0 0 0 2px ${colorWithAlpha(frameColor, 0.12)}`,
              }}
              onPointerDown={(event) => startResize(event, handle.id)}
            />
          ))}
        </div>
      )}
      {selected && !readOnly && (
        <div
          className="nodrag nopan pointer-events-auto absolute right-0 top-[-34px] z-30 flex items-center gap-1 rounded-[4px] border bg-bg-panel/95 px-1.5 py-1 shadow-sm backdrop-blur"
          style={{ borderColor: colorWithAlpha(frameColor, 0.36) }}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
        >
          <div className="flex items-center gap-0.5 border-r border-line/70 pr-1">
            {NOTE_FRAME_COLORS.map((item) => {
              const active = normalizeNoteFrameColor(item.value).toLowerCase() === frameColor.toLowerCase();
              return (
                <button
                  key={item.value}
                  type="button"
                  className={
                    "h-4 w-4 rounded-[3px] border transition hover:scale-110 " +
                    (active ? "ring-2 ring-offset-1 ring-offset-bg-panel" : "")
                  }
                  style={{
                    backgroundColor: item.value,
                    borderColor: colorWithAlpha(item.value, 0.88),
                    ["--tw-ring-color" as string]: item.value,
                  } as CSSProperties}
                  title={`Marco ${item.label}`}
                  aria-label={`Marco ${item.label}`}
                  onClick={() => onPatch?.(note.id, { background: item.value })}
                />
              );
            })}
          </div>
          <div className="flex items-center gap-0.5 border-r border-line/70 pr-1">
            {NOTE_TEXT_COLORS.map((item) => {
              const active = normalizeNoteTextColor(item.value).toLowerCase() === storedTextColor.toLowerCase();
              return (
                <button
                  key={item.value}
                  type="button"
                  className={
                    "h-4 w-4 rounded-full border border-line transition hover:scale-110 " +
                    (active ? "ring-2 ring-offset-1 ring-offset-bg-panel" : "")
                  }
                  style={{
                    backgroundColor: item.value,
                    ["--tw-ring-color" as string]: item.value,
                  } as CSSProperties}
                  title={`Texto ${item.label}`}
                  aria-label={`Texto ${item.label}`}
                  onClick={() => onPatch?.(note.id, { textColor: item.value })}
                />
              );
            })}
          </div>
          <div className="flex items-center gap-0.5 border-r border-line/70 pr-1">
            <button
              type="button"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[2px] border border-line text-ink-secondary transition hover:bg-bg-hover disabled:cursor-not-allowed disabled:opacity-40"
              title={tr("Reducir tamaño de letra", "Reduce font size")}
              aria-label={tr("Reducir tamaño de letra", "Reduce font size")}
              disabled={!canDecreaseFontSize}
              onClick={() => changeFontSize(-NOTE_FONT_SIZE_STEP)}
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[2px] border border-line text-ink-secondary transition hover:bg-bg-hover disabled:cursor-not-allowed disabled:opacity-40"
              title={tr("Aumentar tamaño de letra", "Increase font size")}
              aria-label={tr("Aumentar tamaño de letra", "Increase font size")}
              disabled={!canIncreaseFontSize}
              onClick={() => changeFontSize(NOTE_FONT_SIZE_STEP)}
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
          {linked && (
            <span
              className="inline-flex h-6 items-center gap-1 rounded-[2px] border px-1.5 text-[9px] font-black uppercase tracking-wide"
              style={{
                borderColor: colorWithAlpha(frameColor, 0.36),
                backgroundColor: colorWithAlpha(frameColor, 0.1),
                color: frameColor,
              }}
              title={tr(`Vinculado a ${note.targetType === "node" ? tr("nodo", "node") : "conexion"} ${note.targetId}`, `Linked to ${note.targetType === "node" ? tr("nodo", "node") : "conexion"} ${note.targetId}`)}
            >
              <Link2 className="h-2.5 w-2.5" />
              link
            </span>
          )}
          <button
            type="button"
            className={
              "flex h-6 w-6 shrink-0 items-center justify-center rounded-[2px] border border-line transition hover:bg-bg-hover " +
              (resolved ? "text-amber-600 dark:text-amber-300" : "text-emerald-600 dark:text-emerald-300")
            }
            title={resolved ? "Reabrir comentario" : "Marcar resuelto"}
            onClick={() => onPatch?.(note.id, { status: resolved ? "open" : "resolved" })}
          >
            {resolved ? <RotateCcw className="h-3.5 w-3.5" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[2px] border border-rose-300/60 text-rose-600 transition hover:bg-rose-500/10"
            title={tr("Eliminar recuadro", "Delete box")}
            onClick={() => onDelete?.(note.id)}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
      <textarea
        ref={textareaRef}
        value={draftText}
        readOnly={readOnly}
        autoFocus={!readOnly && selected && !note.text.trim()}
        placeholder={tr("Comentario...", "Comment...")}
        aria-label={tr("Comentario del canvas", "Canvas comment")}
        className="nodrag nopan nowheel pointer-events-auto absolute left-4 right-4 top-4 min-h-0 resize-none bg-transparent outline-none placeholder:text-slate-500/75"
        style={{
          color: textColor,
          fontSize: note.fontSize,
          lineHeight: `${noteLineHeight}px`,
          fontWeight: note.bold ? 800 : 700,
          fontStyle: note.italic ? "italic" : "normal",
          height: commentHeight,
          visibility: "visible",
        }}
        onChange={(event) => {
          isEditingTextRef.current = true;
          rememberSelection(event.target);
          commitTextChange(event.target.value);
        }}
        onSelect={(event) => rememberSelection(event.currentTarget)}
        onKeyUp={(event) => rememberSelection(event.currentTarget)}
        onFocus={(event) => {
          isEditingTextRef.current = true;
          rememberSelection(event.currentTarget);
        }}
        onBlur={(event) => {
          isEditingTextRef.current = false;
          rememberSelection(event.currentTarget);
          if (event.currentTarget.value !== note.text) {
            commitTextChange(event.currentTarget.value);
          }
        }}
        onPointerDown={(event) => {
          selectNote(event);
          rememberSelection(event.currentTarget);
        }}
        onClick={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
      />
    </div>
  );
}
