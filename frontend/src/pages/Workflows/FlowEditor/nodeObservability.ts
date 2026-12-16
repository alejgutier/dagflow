import type { ExecutionDetail, ExecutionLog, ExecutionStatus } from "../../../lib/types";
import { stripAnsiSequences, terminalLineRequestsRedraw } from "../../../lib/terminal";
import { executionLogSeverity } from "../../../lib/executionLogSeverity";

export type ConsoleLineTone = "command" | "system" | "stdout" | "stderr" | "muted" | "success" | "warning";

export interface ConsoleLine {
  id: string;
  text: string;
  tone: ConsoleLineTone;
}

export interface NodeConsoleSnapshot {
  statusLabel: string;
  statusClassName: string;
  runLabel: string;
  runDescription: string;
  live: boolean;
  outputOnly: boolean;
  lines: ConsoleLine[];
  visibleLogs: ExecutionLog[];
}

/**
 * Keep an open node console attached to its current execution. A newer global
 * execution for another node must not make it fall back to older history.
 * Switching is allowed only when the same node has a genuinely newer run.
 */
export function selectNodeConsoleExecutionDetail(
  nodeKey: string,
  currentExecutionId: number | null,
  details: Array<ExecutionDetail | null | undefined>,
) {
  const newest = details
    .filter((detail): detail is ExecutionDetail =>
      Boolean(
        detail &&
          detail.node_executions.some((nodeExecution) => nodeExecution.node_key === nodeKey),
      ),
    )
    .reduce<ExecutionDetail | null>(
      (selected, detail) => (!selected || detail.id > selected.id ? detail : selected),
      null,
    );
  if (currentExecutionId && (!newest || newest.id < currentExecutionId)) return null;
  return newest;
}

export function splitConsoleText(
  text: string | null | undefined,
  tone: ConsoleLineTone,
  prefix: string,
): ConsoleLine[] {
  const raw = String(text ?? "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  if (!raw.trim()) return [];
  return raw.split("\n").map((line, index) => ({
    id: `${prefix}:${index}`,
    text: stripAnsiSequences(line),
    tone,
  }));
}

export function executionLogLines(log: ExecutionLog): ConsoleLine[] {
  const raw = String(log.line ?? "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  return raw.split("\n").map((line, index) => ({
    id: `log:${log.id}:${index}`,
    text: log.stream === "stderr" ? `[stderr] ${stripAnsiSequences(line)}` : stripAnsiSequences(line),
    tone: consoleLogTone(line, log.stream),
  }));
}

const terminalLogUpdates = new WeakMap<ExecutionLog, { line: ConsoleLine; replace: boolean }[]>();

function updatesForLog(log: ExecutionLog) {
  const cached = terminalLogUpdates.get(log);
  if (cached) return cached;
  const updates: { line: ConsoleLine; replace: boolean }[] = [];
  const add = (text: string, replace: boolean) => {
    const [line] = executionLogLines({ ...log, line: text });
    updates.push({ line, replace });
  };
  for (const logicalLine of String(log.line ?? "").replace(/\r\n/g, "\n").split("\n")) {
    const [first, ...redraws] = logicalLine.split("\r");
    if (first || !redraws.length) add(first, terminalLineRequestsRedraw(first));
    for (const text of redraws) add(text, true);
  }
  terminalLogUpdates.set(log, updates);
  return updates;
}

export function consoleLogTone(line: string, stream: ExecutionLog["stream"]): ConsoleLineTone {
  const severity = executionLogSeverity(line);
  if (severity === "error") return "stderr";
  if (severity === "warning") return "warning";
  return stream === "system" ? "system" : "stdout";
}

export function mergeExecutionLogs(current: ExecutionLog[], incoming: ExecutionLog[]) {
  if (!incoming.length) return current;
  if (incoming.every((log, index) => log.id > (index ? incoming[index - 1].id : current.at(-1)?.id ?? 0))) {
    return [...current, ...incoming];
  }
  const byId = new Map<number, ExecutionLog>();
  for (const log of current) byId.set(log.id, log);
  for (const log of incoming) byId.set(log.id, log);
  return [...byId.values()].sort((a, b) => a.id - b.id);
}

export function dedupeConsoleLogs(logs: ExecutionLog[]) {
  const seenIds = new Set<number>();
  const result: ExecutionLog[] = [];
  for (const log of logs) {
    if (seenIds.has(log.id)) continue;
    seenIds.add(log.id);
    result.push(log);
  }
  return result;
}

export function isNodeConsoleLog(log: ExecutionLog, nodeId: string) {
  return log.node_key === nodeId;
}

export function consoleStatusClass(status: ExecutionStatus | null, live: boolean) {
  if (live || status === "running") return "status-text-running";
  if (status === "success") return "text-emerald-300";
  if (status === "failed") return "text-rose-300";
  if (status === "cancelled") return "status-text-cancelled";
  if (status) return "text-amber-300";
  return "text-amber-300";
}

export function isLiveExecutionStatus(status: ExecutionStatus | null) {
  return status === "pending" || status === "queued" || status === "running" || status === "paused";
}

export function buildNodeConsoleSnapshot({
  nodeKey,
  nodeLabel,
  executionId,
  loading,
  fetchingRecent,
  error,
  logs,
  streamConnected,
  status,
  returnCode,
  outputOnly = false,
}: {
  nodeKey: string | null;
  nodeLabel: string;
  executionId: number | null;
  loading: boolean;
  fetchingRecent: boolean;
  error: string | null;
  logs: ExecutionLog[];
  streamConnected: boolean;
  status: ExecutionStatus | null;
  returnCode?: number | null;
  outputOnly?: boolean;
}): NodeConsoleSnapshot {
  const live = isLiveExecutionStatus(status) || (!status && streamConnected);
  const statusLabel = live ? "LIVE" : status ? status.toUpperCase()
    : loading || (fetchingRecent && !executionId) ? "SYNC" : "READY";
  const runLabel = executionId ? `Ejecución #${executionId}` : nodeLabel;
  const runDescription = executionId
    ? live
      ? "Transmitiendo logs en vivo para este nodo."
      : "Última ejecución registrada para este nodo."
    : "Abre esta consola y ejecuta el nodo desde el canvas; los logs aparecerán aquí.";
  const visibleLogs = dedupeConsoleLogs(
    logs.filter((log) =>
      nodeKey && isNodeConsoleLog(log, nodeKey) && (
        !outputOnly || (
          (log.stream === "stdout" || (status === "failed" && log.stream === "stderr")) &&
          !String(log.line ?? "").trimStart().startsWith("::dagflow:")
        )
      ),
    ),
  );
  return {
    statusLabel,
    statusClassName: consoleStatusClass(status, live),
    runLabel,
    runDescription,
    live,
    outputOnly,
    visibleLogs,
    lines: buildNodeConsoleLines({
      nodeKey,
      executionId,
      loading,
      error,
      visibleLogs,
      live,
      status,
      returnCode,
      outputOnly,
    }),
  };
}

export function buildNodeConsoleLines({
  nodeKey,
  executionId,
  loading,
  error,
  visibleLogs,
  live,
  status,
  returnCode,
  outputOnly = false,
}: {
  nodeKey: string | null;
  executionId: number | null;
  loading: boolean;
  error: string | null;
  visibleLogs: ExecutionLog[];
  live: boolean;
  status: ExecutionStatus | null;
  returnCode?: number | null;
  outputOnly?: boolean;
}): ConsoleLine[] {
  const lines: ConsoleLine[] = [];
  const key = nodeKey ?? "node";
  if (!outputOnly) {
    lines.push(
      ...splitConsoleText(
        executionId ? `$ dagflow node console ${key} --execution ${executionId}` : `$ dagflow node console ${key}`,
        "command",
        "node-console-command",
      ),
    );
  }
  if (!executionId) {
    lines.push({
      id: "node-console-waiting",
      text: outputOnly
        ? "Ejecuta el nodo para ver lo que imprime el script."
        : "Sin ejecución asociada todavía. Ejecuta el nodo desde el canvas para ver la salida en vivo.",
      tone: "muted",
    });
  }
  if (loading) {
    lines.push({
      id: "node-console-loading",
      text: outputOnly ? "Cargando salida del script..." : "Leyendo historial de logs...",
      tone: outputOnly ? "muted" : "system",
    });
  }
  if (error) {
    lines.push(...splitConsoleText(error, "warning", "node-console-error"));
  }
  const terminalRowByStream = new Map<string, number>();
  for (const log of visibleLogs) {
    const terminalKey = `${log.node_key ?? "workflow"}:${log.stream}`;
    for (const { line, replace } of updatesForLog(log)) {
      const rowIndex = replace ? terminalRowByStream.get(terminalKey) : undefined;
      if (rowIndex !== undefined) {
        lines[rowIndex] = line;
      } else {
        lines.push(line);
        terminalRowByStream.set(terminalKey, lines.length - 1);
      }
    }
  }
  if (executionId && !loading && visibleLogs.length === 0) {
    lines.push({
      id: "node-console-empty-execution",
      text: outputOnly
        ? live ? "Esperando salida del script..." : "El script no imprimió ninguna línea."
        : live ? "Conectado. Esperando salida del runtime del nodo..." : "Esta ejecución no tiene logs visibles para el nodo.",
      tone: "muted",
    });
  }
  if (!outputOnly && status && isTerminalExecutionStatus(status)) {
    const rc = returnCode !== null && returnCode !== undefined ? ` rc=${returnCode}` : "";
    lines.push({
      id: "node-console-finished",
      text: `Ejecución del nodo finalizada: ${status}${rc}`,
      tone: status === "success" ? "success" : status === "failed" ? "stderr" : "muted",
    });
  }
  return lines;
}

function isTerminalExecutionStatus(status: ExecutionStatus) {
  return status === "success" || status === "failed" || status === "cancelled" || status === "skipped";
}

export function consoleLineClass(tone: ConsoleLineTone) {
  if (tone === "stderr") return "text-rose-300";
  if (tone === "stdout") return "text-slate-100";
  if (tone === "success") return "text-emerald-300";
  if (tone === "warning") return "text-amber-300";
  if (tone === "command") return "text-slate-300";
  if (tone === "system") return "text-sky-200";
  return "text-slate-500";
}
