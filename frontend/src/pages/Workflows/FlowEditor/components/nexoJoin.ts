import { emptyRef, sourceKey, tables, type Explore, type Source, type Review, type Tables } from "../../../../lib/nexo";
import { applyJoinKeyRows, etlNodeIdFromPath, etlOutputToken } from "../nodeConfig/etlConfig";
import type { PanelProps } from "./NexoHost";

function connectedInput({config, inputs}: PanelProps, side: string, index: number) {
  const path = config[side+"_path"];
  const node = String(config[side+"_node_key"] || etlNodeIdFromPath(path) || inputs[index]?.nodeId || "");
  if (path && path !== etlOutputToken(node)) return;
  return inputs.find(input => input.nodeId === node);
}

export function fromHost(ctx: PanelProps, items: Source[]): Tables {
  if (ctx.preset) return ctx.preset;
  const {workflow_id, context} = ctx.scope;
  const connected = (side: string, index: number) => {
    const option = connectedInput(ctx, side, index);
    return items.find(s => s.workflow_id === workflow_id && s.node_key === option?.nodeId &&
      (!option.schema?.executionId || s.execution_id === option.schema.executionId)) ?? emptyRef();
  };
  if (context === "etl_join") return tables([connected("left",0), connected("right",1)]);
  if (context === "etl_group_by" || context === "etl_data_quality_profile" || context === "python_script")
    return tables([connected("input",0)]);
  if (context === "query_lz") {
    const source = items.find(s => s.workflow_id === workflow_id && s.node_key === ctx.nodeKey);
    if (source) return tables([source]);
  }
  return tables([]);
}

// An ordinary Join cannot replay an as-of join, normalized keys or a bridge.
// Only suggest a key patch when both *current* inputs match the reviewed pair.
export function joinPatch(ctx: PanelProps, items: Source[], choice: Explore, review: Review) {
  const route = review.route;
  if (ctx.scope.context !== "etl_join" || choice.context !== "etl_join" || choice.workflow_id !== ctx.scope.workflow_id ||
      review.identity || review.resolution || review.repair || route.semantic?.blocked || !review.native_join || !route.safe || route.memory === "rejected" || route.steps.length !== 1 ||
      route.target !== 1 || choice.dates.some(Boolean) || choice.sources.length !== 2 || ctx.config.how === "cross") return;
  const edge = route.steps[0];
  if (!edge.safe || edge.temporal || edge.left !== 0 || edge.right !== 1 ||
      !edge.left_on.length || edge.left_on.length !== edge.right_on.length) return;
  for (const [i, side] of ["left","right"].entries()) {
    const option = connectedInput(ctx,side,i);
    const ref = choice.sources[i];
    const latest = items.find(s => s.workflow_id === choice.workflow_id && s.node_key === ref.node_key);
    if (!option || !latest || ref.node_key !== option.nodeId || sourceKey(latest) !== sourceKey(ref) ||
        (option.schema?.executionId && option.schema.executionId !== ref.execution_id)) return;
    if (!ctx.config[side+"_path"] && !ctx.config[side+"_node_key"]) return;
    const fields = i === 0 ? edge.left_on : edge.right_on;
    if (fields.some(k => !k.trim() || k.trim() !== k || /[,\n]/.test(k) || !Object.hasOwn(latest.schema,k) ||
        (option.schema?.columns.length && !option.schema.columns.includes(k)))) return;
  }
  return applyJoinKeyRows(edge.left_on.map((left,i) => ({left,right:edge.right_on[i]})));
}
