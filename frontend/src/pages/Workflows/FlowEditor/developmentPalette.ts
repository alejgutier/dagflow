import type { DevelopmentConsole, NodeType } from "../../../lib/types";
import { latestDevelopmentNodes } from "../../../lib/developmentNodes";

// Saved nodes keep access to the exact revision granted to the account.
export function mimicRevisions(access: DevelopmentConsole | undefined): number[] {
  if (!access?.can_manage) return [];
  return [1, 2].filter(revision => access.nodes.some(item =>
    item.type === "mimic" && item.revision === revision && item.enabled));
}

// A development grant authorizes one node type and one revision, even in
// private workflows. Reuse the same decision for search, click and drag/drop.
export function developmentRevisions(
  privateWorkflow: boolean | undefined,
  access: DevelopmentConsole | undefined,
): Partial<Record<NodeType, number>> {
  const revisions: Partial<Record<NodeType, number>> = {};
  if (!privateWorkflow || !access?.can_manage) return revisions;
  for (const entry of latestDevelopmentNodes(access.nodes)) {
    if (entry.enabled) revisions[entry.type] = entry.revision;
  }
  return revisions;
}

export function canOpenParadox(workflowId:number | undefined, revision:unknown, access:DevelopmentConsole | undefined) {
  return revision === 1 && !!access?.can_manage && access.workflows.some(flow => flow.id === workflowId) &&
    hasDevelopmentRevision(access, "paradox", revision);
}

function hasDevelopmentRevision(access:DevelopmentConsole, type:NodeType, revision:unknown) {
  return access.nodes.some(item => item.type === type && item.revision === revision && item.enabled);
}

export function canOpenNexo(workflowId: number | undefined, type: NodeType, revision: unknown,
                            access: DevelopmentConsole | undefined) {
  if (!access?.can_manage || !workflowId || !access.workflows.some(flow => flow.id === workflowId) ||
      !hasDevelopmentRevision(access, "nexo", 1)) return false;
  if (type === "nexo") return revision === 1;
  if (type === "semantic" || type === "mimic" || type === "paradox") {
    return hasDevelopmentRevision(access, type, revision);
  }
  return ["etl_join","query_lz","python_script","etl_group_by","etl_data_quality_profile"].includes(type);
}
