import type { DevelopmentConsole } from "./types";

type DevelopmentNode = DevelopmentConsole["nodes"][number];

export function latestDevelopmentNodes(nodes: DevelopmentNode[]) {
  const latest = new Map<DevelopmentNode["type"], DevelopmentNode>();
  for (const node of nodes) {
    const current = latest.get(node.type);
    if (!current || node.revision > current.revision) latest.set(node.type, node);
  }
  return Array.from(latest.values());
}
