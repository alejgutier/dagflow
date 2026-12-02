import type { ExecutionCanvas, ExecutionCanvasNode, ExecutionDetail } from "../../../lib/types";
import { knownNodeType } from "./resourceFormatters";

function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(
    (item): item is Record<string, unknown> => item !== null && typeof item === "object" && !Array.isArray(item),
  ) : [];
}

/** Older servers already provide node results and may include the saved graph. */
export function canvasFromExecutionDetail(
  detail: ExecutionDetail,
  failure: NonNullable<ExecutionCanvasNode["failure"]>,
): ExecutionCanvas {
  const runs = new Map(detail.node_executions.map((row) => [row.node_key, row]));
  const approvals = new Map(detail.approval_requests?.map((request) => [request.node_key, request.status]));
  const snapshot = detail.run_config?._dagflow_execution_graph_snapshot as
    { nodes?: unknown; edges?: unknown } | null | undefined;
  const savedNodes = records(snapshot?.nodes).filter((node) => typeof node.node_key === "string");
  const nodes: ExecutionCanvasNode[] = (savedNodes.length ? savedNodes : [...runs.values()]).map((node, index) => {
    const nodeKey = String(node.node_key);
    const run = runs.get(nodeKey) ?? null;
    const type = knownNodeType("type" in node ? node.type : null);
    const approval = approvals.get(nodeKey);
    let decision: ExecutionCanvasNode["decision"] = null;
    if (type === "branch" && run?.status === "success" && run.return_code === 0) decision = "true";
    if (type === "branch" && run?.status === "failed" && run.return_code === 1 && !run.error_message) decision = "false";
    if (type === "human_approval" && (approval === "approved" || approval === "rejected")) {
      decision = approval;
    }
    const name = "name" in node ? node.name : null;
    const x = "position_x" in node ? node.position_x : null;
    const y = "position_y" in node ? node.position_y : null;
    return {
      node_key: nodeKey,
      name: typeof name === "string" ? name : run?.node_name ?? nodeKey,
      type,
      position_x: typeof x === "number" && Number.isFinite(x) ? x : (index % 4) * 232,
      position_y: typeof y === "number" && Number.isFinite(y) ? y : Math.floor(index / 4) * 160,
      run,
      decision,
      failure: run?.status === "failed" && !decision ? failure : null,
    };
  });

  const keys = new Set(nodes.map((node) => node.node_key));
  const edges: ExecutionCanvas["edges"] = [];
  if (savedNodes.length) {
    for (const { source_node_key, target_node_key, condition } of records(snapshot?.edges)) {
      if (typeof source_node_key !== "string" || typeof target_node_key !== "string"
        || !keys.has(source_node_key) || !keys.has(target_node_key)) continue;
      if (condition !== "on_success" && condition !== "on_failure" && condition !== "always") continue;
      edges.push({ source_node_key, target_node_key, condition, route: "unknown" });
    }
  }
  return {
    id: detail.id,
    workflow_id: detail.workflow_id,
    status: detail.status,
    created_at: detail.created_at,
    started_at: detail.started_at,
    finished_at: detail.finished_at,
    error_message: detail.error_message,
    graph_source: savedNodes.length ? "execution" : "unavailable",
    nodes,
    edges,
  };
}
