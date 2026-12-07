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

export function consoleLogTone(line: string, stream: ExecutionLog["stream"]): ConsoleLineTone {
  const severity = executionLogSeverity(line);
  if (severity === "error") return "stderr";
  if (severity === "warning") return "warning";
  return stream === "system" ? "system" : "stdout";
}

export function mergeExecutionLogs(current: ExecutionLog[], incoming: ExecutionLog[]) {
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
  const live = streamConnected || isLiveExecutionStatus(status);
  const statusLabel = live
    ? "LIVE"
    : loading || (fetchingRecent && !executionId)
      ? "SYNC"
      : status
        ? status.toUpperCase()
        : "READY";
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
  const appendLogLine = (log: ExecutionLog, text: string) => {
    const nextLines = executionLogLines({ ...log, line: text });
    for (const nextLine of nextLines) {
      lines.push(nextLine);
      terminalRowByStream.set(`${log.node_key ?? "workflow"}:${log.stream}`, lines.length - 1);
    }
  };
  const replaceLogLine = (log: ExecutionLog, text: string) => {
    const terminalKey = `${log.node_key ?? "workflow"}:${log.stream}`;
    const rowIndex = terminalRowByStream.get(terminalKey);
    if (rowIndex === undefined) {
      appendLogLine(log, text);
      return;
    }
    const replacement = executionLogLines({ ...log, line: text })[0];
    if (replacement) lines[rowIndex] = replacement;
  };
  for (const log of visibleLogs) {
    const logicalLines = String(log.line ?? "").replace(/\r\n/g, "\n").split("\n");
    for (const logicalLine of logicalLines) {
      if (!logicalLine.includes("\r")) {
        if (terminalLineRequestsRedraw(logicalLine)) {
          replaceLogLine(log, logicalLine);
        } else {
          appendLogLine(log, logicalLine);
        }
        continue;
      }
      logicalLine.split("\r").forEach((part, index) => {
        if (index === 0) {
          if (part) {
            if (terminalLineRequestsRedraw(part)) replaceLogLine(log, part);
            else appendLogLine(log, part);
          }
          return;
        }
        replaceLogLine(log, part);
      });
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
