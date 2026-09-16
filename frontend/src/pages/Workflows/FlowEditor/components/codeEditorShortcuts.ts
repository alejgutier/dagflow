export type EditorPlatform = "mac" | "windows";

export interface EditorEdit {
  value: string;
  selectionStart: number;
  selectionEnd: number;
}

export interface EditorShortcutDefinition {
  id: string;
  group: "General" | "Edición" | "Líneas";
  label: string;
  description: string;
  mac: string[][];
  windows: string[][];
  requiresComment?: boolean;
  requiresRun?: boolean;
}

export const EDITOR_SHORTCUTS: EditorShortcutDefinition[] = [
  {
    id: "help",
    group: "General",
    label: "Ver atajos",
    description: "Abre esta guía contextual del editor.",
    mac: [["F1"]],
    windows: [["F1"]],
  },
  {
    id: "save",
    group: "General",
    label: "Guardar archivo",
    description: "Guarda el archivo activo cuando la pantalla permite edición.",
    mac: [["⌘", "S"]],
    windows: [["Ctrl", "S"]],
  },
  {
    id: "run",
    group: "General",
    label: "Ejecutar",
    description: "Ejecuta el código desde los editores que soportan ejecución directa.",
    mac: [["⌘", "Enter"]],
    windows: [["Ctrl", "Enter"]],
    requiresRun: true,
  },
  {
    id: "undo-redo",
    group: "Edición",
    label: "Deshacer / rehacer",
    description: "Recorre el historial local de cambios del editor.",
    mac: [["⌘", "Z"], ["⇧", "⌘", "Z"]],
    windows: [["Ctrl", "Z"], ["Ctrl", "Y"]],
  },
  {
    id: "select-all",
    group: "Edición",
    label: "Seleccionar todo",
    description: "Selecciona todo el contenido del archivo activo.",
    mac: [["⌘", "A"]],
    windows: [["Ctrl", "A"]],
  },
  {
    id: "comment",
    group: "Edición",
    label: "Comentar / descomentar líneas",
    description: "Alterna el comentario de la línea actual o de todas las líneas seleccionadas.",
    mac: [["⌘", "/"]],
    windows: [["Ctrl", "/"]],
    requiresComment: true,
  },
  {
    id: "indent",
    group: "Edición",
    label: "Indentar / quitar indentación",
    description: "Aplica la operación a la línea actual o al bloque seleccionado.",
    mac: [["Tab"], ["⇧", "Tab"], ["⌘", "]"], ["⌘", "["]],
    windows: [["Tab"], ["Shift", "Tab"], ["Ctrl", "]"], ["Ctrl", "["]],
  },
  {
    id: "move-line",
    group: "Líneas",
    label: "Mover líneas",
    description: "Mueve la línea actual o el bloque seleccionado sin perder la selección.",
    mac: [["⌥", "↑"], ["⌥", "↓"]],
    windows: [["Alt", "↑"], ["Alt", "↓"]],
  },
  {
    id: "duplicate-line",
    group: "Líneas",
    label: "Duplicar líneas",
    description: "Copia la línea o selección completa arriba o abajo.",
    mac: [["⇧", "⌥", "↑"], ["⇧", "⌥", "↓"]],
    windows: [["Shift", "Alt", "↑"], ["Shift", "Alt", "↓"]],
  },
  {
    id: "delete-line",
    group: "Líneas",
    label: "Eliminar líneas",
    description: "Elimina la línea actual o todas las líneas incluidas en la selección.",
    mac: [["⇧", "⌘", "K"]],
    windows: [["Ctrl", "Shift", "K"]],
  },
];

interface SelectedLines {
  lines: string[];
  offsets: number[];
  startLine: number;
  endLine: number;
  blockStart: number;
  blockEnd: number;
}

interface TextEdit {
  start: number;
  end: number;
  text: string;
}

function clampOffset(value: string, offset: number): number {
  return Math.max(0, Math.min(value.length, offset));
}

function lineIndexAt(offsets: number[], offset: number): number {
  let index = 0;
  for (let candidate = 1; candidate < offsets.length; candidate += 1) {
    if (offsets[candidate] > offset) break;
    index = candidate;
  }
  return index;
}

function selectedLines(value: string, selectionStart: number, selectionEnd: number): SelectedLines {
  const lines = value.split("\n");
  const offsets: number[] = [];
  let offset = 0;
  for (const line of lines) {
    offsets.push(offset);
    offset += line.length + 1;
  }
  const safeStart = clampOffset(value, Math.min(selectionStart, selectionEnd));
  const safeEnd = clampOffset(value, Math.max(selectionStart, selectionEnd));
  const startLine = lineIndexAt(offsets, safeStart);
  const endProbe = safeEnd > safeStart ? safeEnd - 1 : safeEnd;
  const endLine = lineIndexAt(offsets, endProbe);
  return {
    lines,
    offsets,
    startLine,
    endLine,
    blockStart: offsets[startLine],
    blockEnd: offsets[endLine] + lines[endLine].length,
  };
}

function mapOffset(offset: number, edits: TextEdit[]): number {
  let delta = 0;
  for (const edit of edits) {
    if (offset < edit.start) break;
    const removedLength = edit.end - edit.start;
    const insertedLength = edit.text.length;
    if (offset <= edit.end) {
      return edit.start + delta + insertedLength;
    }
    delta += insertedLength - removedLength;
  }
  return offset + delta;
}

function applyTextEdits(
  value: string,
  selectionStart: number,
  selectionEnd: number,
  edits: TextEdit[],
): EditorEdit {
  const ordered = [...edits].sort((left, right) => left.start - right.start);
  let nextValue = value;
  for (let index = ordered.length - 1; index >= 0; index -= 1) {
    const edit = ordered[index];
    nextValue = `${nextValue.slice(0, edit.start)}${edit.text}${nextValue.slice(edit.end)}`;
  }
  return {
    value: nextValue,
    selectionStart: mapOffset(selectionStart, ordered),
    selectionEnd: mapOffset(selectionEnd, ordered),
  };
}

export function indentEditorLines(
  value: string,
  selectionStart: number,
  selectionEnd: number,
  outdent = false,
): EditorEdit {
  const selected = selectedLines(value, selectionStart, selectionEnd);
  const edits: TextEdit[] = [];
  for (let index = selected.startLine; index <= selected.endLine; index += 1) {
    const start = selected.offsets[index];
    if (!outdent) {
      edits.push({ start, end: start, text: "  " });
      continue;
    }
    const line = selected.lines[index];
    const removable = line.startsWith("\t") ? 1 : Math.min(2, line.match(/^ */)?.[0].length ?? 0);
    if (removable > 0) edits.push({ start, end: start + removable, text: "" });
  }
  return applyTextEdits(value, selectionStart, selectionEnd, edits);
}

export function toggleEditorLineComment(
  value: string,
  selectionStart: number,
  selectionEnd: number,
  prefix: string,
): EditorEdit {
  const selected = selectedLines(value, selectionStart, selectionEnd);
  const nonBlankLines = selected.lines
    .slice(selected.startLine, selected.endLine + 1)
    .filter((line) => line.trim().length > 0);
  const escapedPrefix = prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const commentPattern = new RegExp(`^(\\s*)${escapedPrefix}(?: )?`);
  const shouldUncomment = nonBlankLines.length > 0 && nonBlankLines.every((line) => commentPattern.test(line));
  const edits: TextEdit[] = [];

  for (let index = selected.startLine; index <= selected.endLine; index += 1) {
    const line = selected.lines[index];
    if (!line.trim()) continue;
    const lineStart = selected.offsets[index];
    const indentation = line.match(/^\s*/)?.[0].length ?? 0;
    if (shouldUncomment) {
      const match = line.match(commentPattern);
      if (!match) continue;
      const start = lineStart + match[1].length;
      edits.push({ start, end: start + match[0].length - match[1].length, text: "" });
    } else {
      const start = lineStart + indentation;
      edits.push({ start, end: start, text: `${prefix} ` });
    }
  }
  return applyTextEdits(value, selectionStart, selectionEnd, edits);
}

export function moveEditorLines(
  value: string,
  selectionStart: number,
  selectionEnd: number,
  direction: "up" | "down",
): EditorEdit {
  const selected = selectedLines(value, selectionStart, selectionEnd);
  const block = value.slice(selected.blockStart, selected.blockEnd);
  if (direction === "up") {
    if (selected.startLine === 0) return { value, selectionStart, selectionEnd };
    const previousStart = selected.offsets[selected.startLine - 1];
    const previous = value.slice(previousStart, selected.blockStart - 1);
    const delta = previous.length + 1;
    return {
      value: `${value.slice(0, previousStart)}${block}\n${previous}${value.slice(selected.blockEnd)}`,
      selectionStart: selectionStart - delta,
      selectionEnd: selectionEnd - delta,
    };
  }

  if (selected.endLine >= selected.lines.length - 1) return { value, selectionStart, selectionEnd };
  const followingStart = selected.blockEnd + 1;
  const followingEnd = selected.offsets[selected.endLine + 1] + selected.lines[selected.endLine + 1].length;
  const following = value.slice(followingStart, followingEnd);
  const delta = following.length + 1;
  return {
    value: `${value.slice(0, selected.blockStart)}${following}\n${block}${value.slice(followingEnd)}`,
    selectionStart: selectionStart + delta,
    selectionEnd: selectionEnd + delta,
  };
}

export function duplicateEditorLines(
  value: string,
  selectionStart: number,
  selectionEnd: number,
  direction: "up" | "down",
): EditorEdit {
  const selected = selectedLines(value, selectionStart, selectionEnd);
  const block = value.slice(selected.blockStart, selected.blockEnd);
  if (direction === "up") {
    return {
      value: `${value.slice(0, selected.blockStart)}${block}\n${value.slice(selected.blockStart)}`,
      selectionStart,
      selectionEnd,
    };
  }
  const delta = block.length + 1;
  return {
    value: `${value.slice(0, selected.blockEnd)}\n${block}${value.slice(selected.blockEnd)}`,
    selectionStart: selectionStart + delta,
    selectionEnd: selectionEnd + delta,
  };
}

export function deleteEditorLines(
  value: string,
  selectionStart: number,
  selectionEnd: number,
): EditorEdit {
  const selected = selectedLines(value, selectionStart, selectionEnd);
  if (selected.blockEnd < value.length) {
    return {
      value: `${value.slice(0, selected.blockStart)}${value.slice(selected.blockEnd + 1)}`,
      selectionStart: selected.blockStart,
      selectionEnd: selected.blockStart,
    };
  }
  if (selected.blockStart > 0) {
    const cursor = selected.blockStart - 1;
    return {
      value: value.slice(0, cursor),
      selectionStart: cursor,
      selectionEnd: cursor,
    };
  }
  return { value: "", selectionStart: 0, selectionEnd: 0 };
}

export function editorLineColumn(value: string, cursor: number): { line: number; column: number } {
  const safeCursor = clampOffset(value, cursor);
  const before = value.slice(0, safeCursor);
  const lineStart = before.lastIndexOf("\n") + 1;
  return {
    line: before.split("\n").length,
    column: safeCursor - lineStart + 1,
  };
}

export function detectEditorPlatform(platformValue: string): EditorPlatform {
  return /mac|iphone|ipad|ipod/i.test(platformValue) ? "mac" : "windows";
}
