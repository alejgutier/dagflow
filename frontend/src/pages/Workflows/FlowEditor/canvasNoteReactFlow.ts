import type { Node } from "@xyflow/react";

import type { CanvasNote } from "./canvasNotes";

export function canvasNoteToReactFlowNode(
  note: CanvasNote,
  readOnly: boolean,
  onPatch?: (id: string, patch: Partial<CanvasNote>) => void,
  onDelete?: (id: string) => void,
): Node {
  return {
    id: note.id,
    type: "canvasNote",
    position: note.position,
    selected: false,
    draggable: !readOnly,
    dragHandle: ".canvas-note-drag-edge",
    selectable: false,
    focusable: false,
    connectable: false,
    style: {
      width: note.width,
      height: note.height,
      zIndex: 0,
      visibility: "visible",
      pointerEvents: "none",
    },
    data: {
      note,
      readOnly,
      onPatch,
      onDelete,
    },
  } as Node;
}
