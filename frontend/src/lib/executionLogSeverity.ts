import { stripAnsiSequences } from "./terminal";

export type ExecutionLogSeverity = "error" | "warning" | "info" | "neutral";

const LOG_LEVEL = "CRITICAL|FATAL|ERROR|WARN(?:ING)?|INFO|DEBUG|TRACE|NOTICE";
const taggedLevel = new RegExp(`(?:^|[\\s|])\\[(${LOG_LEVEL})\\](?=[\\s:|]|$)`, "i");
const leadingLevel = new RegExp(`^(?:(?:\\d{4}-\\d{2}-\\d{2}[ T][\\d:.,+-]+Z?|\\d{2}:\\d{2}:\\d{2}[.,\\d]*)\\s*[-|]?\\s*)?(?:\\|\\s*)?(${LOG_LEVEL})(?=[:|\\s]|$)`);

export function executionLogSeverity(value: string): ExecutionLogSeverity {
  const line = stripAnsiSequences(value).trim().replace(/^\[(?:stderr|stdout|system|dagflow)\]\s*/gi, "");
  const tagged = line.match(taggedLevel)?.[1];
  const level = (tagged ?? line.match(leadingLevel)?.[1] ?? line.match(/^(error|warning|warn|info|debug|critical|fatal):/i)?.[1])?.toUpperCase();
  if (level) {
    if (level === "ERROR" || level === "FATAL" || level === "CRITICAL") return "error";
    return level.startsWith("WARN") ? "warning" : "info";
  }
  if (/(?:^|:\s+)(?:[\w.]*[A-Z]\w*Warning|Warning):\s/.test(line)) return "warning";
  if (
    /^Traceback \(most recent call last\):/.test(line)
    || /^(?:[\w.]*\.)?(?:[A-Z]\w*(?:Error|Exception)|Exception|PythonProjectRecoveryBlocked):/.test(line)
    || /^(?:<<< node .* FAILED\b|loop body node failed:|ejecución del nodo finalizada: failed\b|fallo del nodo\b)/i.test(line)
  ) return "error";
  return "neutral";
}

export function executionLogColor(severity: ExecutionLogSeverity) {
  if (severity === "error") return "text-[rgb(var(--color-error))]";
  if (severity === "warning") return "text-[rgb(var(--color-warning))]";
  return "";
}
