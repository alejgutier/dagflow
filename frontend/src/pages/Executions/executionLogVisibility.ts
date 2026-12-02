import type { ExecutionLog } from "../../lib/types";

const ROUTINE_SYSTEM_LOG_PATTERNS = [
  /^\[dagflow\] (?:>>> node |<<< node .+ OK \(rc=0\)|recursos nodo:|Plan:|Partial run scope:|Resuming workflow |Starting workflow |Workflow finished with status:|Frozen already-successful node\(s\):|Shell paso \d+\/\d+:|Contenido de |Workflow pausado de forma durable |Fresh full run:)/,
  /^\[dagflow\] captured XCom output '/,
  /^\[dagflow\] node '.+' became runnable after direct parents completed$/,
  /^\[dagflow\] dataset handle v1 registered /,
  /^\[dagflow\] loop .+ iteration \d+\/\d+: parallel body max_workers=\d+$/,
  /^\[dagflow\] ETL node .+ starting$/,
  /^\[dagflow\] Python runtime: \d+ workflow parameter\(s\) available\.$/,
  /^\[dagflow\] DataFrame de entrada disponible como 'df' /,
  /^\[dagflow\] Python script \d+\/\d+: /,
];

/** Presentation-only filter: the stored execution log remains complete. */
export function isRoutineExecutionLog(log: Pick<ExecutionLog, "line" | "stream">): boolean {
  const line = String(log.line ?? "").trim();
  if (line.startsWith("::dagflow:node ")) return true;
  if (log.stream !== "system") return false;
  if (line.startsWith("::dagflow:sensor ")) return true;
  return ROUTINE_SYSTEM_LOG_PATTERNS.some((pattern) => pattern.test(line));
}
