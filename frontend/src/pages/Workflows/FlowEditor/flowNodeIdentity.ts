import type { Node } from "@xyflow/react";
import { nanoid } from "nanoid";

import type { WorkflowDetail } from "../../../lib/types";
import type { SfNodeData } from "./flowEditorTypes";

export function patchPersistedNodeIds(
  nodes: Node[],
  savedWorkflow: Pick<WorkflowDetail, "nodes">,
): { nodes: Node[]; changed: boolean } {
  const persistedIdsByKey = new Map(
    savedWorkflow.nodes.map((node) => [node.node_key, node.id] as const),
  );
  if (persistedIdsByKey.size === 0) return { nodes, changed: false };
  let changed = false;
  const nextNodes = nodes.map((node) => {
    const persistedId = persistedIdsByKey.get(node.id);
    if (!persistedId) return node;
    const data = node.data as SfNodeData;
    if (data.node_id === persistedId) return node;
    changed = true;
    return {
      ...node,
      data: {
        ...data,
        node_id: persistedId,
      } as SfNodeData,
    };
  });
  return { nodes: changed ? nextNodes : nodes, changed };
}

export function makeSessionId() {
  const cryptoId = globalThis.crypto?.randomUUID?.();
  return cryptoId ?? `presence_${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

export function makeCanvasNodeId() {
  return `n_${nanoid(10)}`;
}

export function makeUniqueCanvasNodeId(existingIds: Iterable<string>) {
  const usedIds = new Set(existingIds);
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const candidate = makeCanvasNodeId();
    if (!usedIds.has(candidate)) return candidate;
  }
  let suffix = usedIds.size + 1;
  let fallback = `n_${suffix}`;
  while (usedIds.has(fallback)) {
    suffix += 1;
    fallback = `n_${suffix}`;
  }
  return fallback;
}
