import type { ExecutionLog, ExecutionStatus, LocalPythonCompileResult } from "../../../../lib/types";
import { stripAnsiSequences, terminalLineRequestsRedraw } from "../../../../lib/terminal";
import type { PythonTerminalLine, PythonTerminalLineTone } from "../components/PythonRuntimePanels";
import type { InlineProjectForm, PythonScriptHubItem } from "./types";
import { textInputValue } from "./etlConfig";

export function emptyInlineProjectForm(): InlineProjectForm {
  return {
    source: "local",
    local_path: "",
    repo_url: "",
    repo_branch: "master",
    azure_pat: "",
    entry_point: "",
    run_as_module: true,
    default_args: "",
  };
}

export const PYTHON_SCRIPT_PRIORITY_STEP = 10;

export function pythonScriptStableId(path: string, index: number) {
  let hash = 0;
  for (let i = 0; i < path.length; i += 1) {
    hash = (hash * 31 + path.charCodeAt(i)) >>> 0;
  }
  return `py-${index}-${hash.toString(36)}`;
}

export function pythonScriptHubItems(config: Record<string, unknown>): PythonScriptHubItem[] {
  const rawScripts = Array.isArray(config.scripts) ? config.scripts : [];
  const scripts = rawScripts
    .map((item, index) => {
      if (!item || typeof item !== "object") return null;
      const record = item as Record<string, unknown>;
      const path = String(record.path ?? record.script_path ?? "").trim();
      const args = textInputValue(record.args);
      const rawPriority = Number(record.priority);
      const priority = Number.isFinite(rawPriority) ? rawPriority : (index + 1) * PYTHON_SCRIPT_PRIORITY_STEP;
      return {
        id:
          typeof record.id === "string" && record.id.trim()
            ? record.id
            : pythonScriptStableId(path, index),
        path,
        args,
        priority,
        enabled: record.enabled !== false,
      };
    })
    .filter((item): item is PythonScriptHubItem => Boolean(item));

  if (scripts.length) {
    return scripts.sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));
  }

  const legacyPath = String(config.script_path ?? "").trim();
  if (!legacyPath) return [];
  return [
    {
      id: pythonScriptStableId(legacyPath, 0),
      path: legacyPath,
      args: textInputValue(config.args),
      priority: PYTHON_SCRIPT_PRIORITY_STEP,
      enabled: true,
    },
  ];
}

export function pythonScriptConfigWithItems(
  config: Record<string, unknown>,
  items: PythonScriptHubItem[],
): Record<string, unknown> {
  const normalized = items.map((item, index) => ({
    id: item.id || pythonScriptStableId(item.path, index),
    path: item.path,
    args: item.args,
    priority: (index + 1) * PYTHON_SCRIPT_PRIORITY_STEP,
    enabled: item.enabled !== false,
  }));
  const primary = normalized.find((item) => item.enabled && item.path.trim()) ?? normalized.find((item) => item.path.trim());
  return {
    ...config,
    scripts: normalized,
    script_path: primary?.path ?? "",
  };
}

export function pythonScriptFileName(path: string): string {
  const clean = path.trim();
  if (!clean) return "sin_archivo.py";
  const slash = Math.max(clean.lastIndexOf("/"), clean.lastIndexOf("\\"));
  return slash >= 0 ? clean.slice(slash + 1) || clean : clean;
}

export function pythonPackageSpecsFromText(value: unknown): string[] {
  const seen = new Set<string>();
  const specs: string[] = [];
  String(value ?? "")
    .split(/[\n,;]+/)
    .map((item) => item.trim())
    .filter(Boolean)
    .forEach((item) => {
      const key = item.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      specs.push(item);
    });
  return specs;
}

export function splitTerminalText(text: string | null | undefined, tone: PythonTerminalLineTone, prefix: string): PythonTerminalLine[] {
  const raw = String(text ?? "").replace(/\r\n/g, "\n");
  if (!raw.trim()) return [];
  return raw.split("\n").map((line, index) => ({
    id: `${prefix}:${index}`,
    text: line,
    tone,
  }));
}

export function pythonTerminalLogLines(log: ExecutionLog): PythonTerminalLine[] {
  const tone: PythonTerminalLineTone =
    log.stream === "stderr" ? "stderr" : log.stream === "stdout" ? "stdout" : "system";
  const raw = String(log.line ?? "").replace(/\r\n/g, "\n");
  return raw.split("\n").map((line, index) => ({
    id: `log:${log.id}:${index}`,
    text: log.stream === "stderr" ? `[stderr] ${stripAnsiSequences(line)}` : stripAnsiSequences(line),
    tone,
  }));
}

export function pythonTerminalLinesFromLogs(logs: ExecutionLog[]): PythonTerminalLine[] {
  const rows: PythonTerminalLine[] = [];
  const lastRowByTerminal = new Map<string, number>();

  const append = (log: ExecutionLog, text: string) => {
    const tone: PythonTerminalLineTone = log.stream === "stderr" ? "stderr" : "stdout";
    rows.push({
      id: `log:${log.id}:${rows.length}`,
      text: log.stream === "stderr" ? `[stderr] ${text}` : text,
      tone,
    });
    lastRowByTerminal.set(`${log.node_key ?? "workflow"}:${log.stream}`, rows.length - 1);
  };

  const replace = (log: ExecutionLog, text: string) => {
    const terminalKey = `${log.node_key ?? "workflow"}:${log.stream}`;
    const rowIndex = lastRowByTerminal.get(terminalKey);
    if (rowIndex === undefined) {
      append(log, text);
      return;
    }
    rows[rowIndex] = {
      id: `log:${log.id}:${rowIndex}`,
      text: log.stream === "stderr" ? `[stderr] ${text}` : text,
      tone: log.stream === "stderr" ? "stderr" : "stdout",
    };
  };

  for (const log of logs) {
    const logicalLines = String(log.line ?? "").replace(/\r\n/g, "\n").split("\n");
    for (const logicalLine of logicalLines) {
      if (!logicalLine.includes("\r")) {
        if (terminalLineRequestsRedraw(logicalLine)) replace(log, logicalLine);
        else append(log, logicalLine);
        continue;
      }
      logicalLine.split("\r").forEach((part, index) => {
        if (index === 0) {
          if (part) {
            if (terminalLineRequestsRedraw(part)) replace(log, part);
            else append(log, part);
          }
          return;
        }
        replace(log, part);
      });
    }
  }
  return rows;
}

export function isUserVisiblePythonLog(log: ExecutionLog): boolean {
  return log.stream === "stdout" || log.stream === "stderr";
}

const PYTHON_SCRIPT_START_PATTERN = /^\[dagflow\] Python script (\d+)\/(\d+):\s*(.+?)\s*$/;

function normalizedPythonScriptPath(value: string): string {
  const normalized = value.trim().replace(/\\/g, "/").replace(/\/{2,}/g, "/");
  return /^[A-Za-z]:\//.test(normalized) ? normalized.toLowerCase() : normalized;
}

function pythonScriptStartMarker(log: ExecutionLog) {
  if (log.stream !== "system") return null;
  const match = String(log.line ?? "").match(PYTHON_SCRIPT_START_PATTERN);
  if (!match) return null;
  return {
    position: Number(match[1]),
    total: Number(match[2]),
    path: normalizedPythonScriptPath(match[3]),
  };
}

export function pythonVisibleLogsForScript(
  logs: ExecutionLog[],
  options: {
    nodeKey: string | null;
    scriptPath: string;
    scriptPosition: number | null;
  },
): ExecutionLog[] {
  const nodeLogs = logs.filter(
    (log) => !options.nodeKey || log.node_key === options.nodeKey || log.node_key === null,
  );
  const hasScriptBoundaries = nodeLogs.some((log) => pythonScriptStartMarker(log) !== null);
  if (!hasScriptBoundaries) {
    return dedupePythonVisibleLogs(nodeLogs.filter(isUserVisiblePythonLog));
  }

  const targetPath = normalizedPythonScriptPath(options.scriptPath);
  let activeSegment = false;
  const visible: ExecutionLog[] = [];
  for (const log of nodeLogs) {
    const marker = pythonScriptStartMarker(log);
    if (marker) {
      activeSegment = Boolean(
        (targetPath && marker.path === targetPath) ||
          (options.scriptPosition !== null && marker.position === options.scriptPosition),
      );
      continue;
    }
    if (activeSegment && isUserVisiblePythonLog(log)) visible.push(log);
  }
  return dedupePythonVisibleLogs(visible);
}

export function dedupePythonVisibleLogs(logs: ExecutionLog[]): ExecutionLog[] {
  const seenIds = new Set<number>();
  const result: ExecutionLog[] = [];
  for (const log of logs) {
    if (seenIds.has(log.id)) continue;
    seenIds.add(log.id);
    result.push(log);
  }
  return result;
}

export function pythonTerminalStatusLabel(
  status: ExecutionStatus | null,
  streaming: boolean,
  compiling: boolean,
  compileResult: LocalPythonCompileResult | null,
): string {
  if (streaming) return "LIVE";
  if (status) return status.toUpperCase();
  if (compiling) return "CHECK";
  if (compileResult?.ok) return "OK";
  if (compileResult) return "ERROR";
  return "READY";
}

export function pythonTerminalStatusClass(status: ExecutionStatus | null, streaming: boolean, compileOk: boolean | undefined) {
  if (streaming || status === "running") return "status-text-running";
  if (status === "success") return "text-emerald-300";
  if (status === "failed") return "text-rose-300";
  if (status === "cancelled") return "status-text-cancelled";
  if (status) return "text-amber-300";
  if (compileOk) return "text-emerald-300";
  return "text-amber-300";
}

export function randomPythonScriptKey(length = 6): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
  const cryptoObject = globalThis.crypto;
  if (cryptoObject?.getRandomValues) {
    const bytes = new Uint8Array(length);
    cryptoObject.getRandomValues(bytes);
    return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join("");
  }
  return Array.from({ length }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join("");
}

export function nextPythonDraftPath(items: PythonScriptHubItem[]): string {
  const used = new Set(items.map((item) => pythonScriptFileName(item.path).toLowerCase()));
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    const filename = `script_${randomPythonScriptKey()}.py`;
    if (!used.has(filename.toLowerCase())) return filename;
  }
  return `script_${Date.now().toString(36)}.py`;
}

export const EXECUTION_ENTRY_SUFFIX = ".ejecucion";

export function normalizeExecutionEntryPoint(value: string, runAsModule: boolean) {
  let text = value.trim();
  if (!text || !runAsModule) return text;
  while (text.endsWith(`${EXECUTION_ENTRY_SUFFIX}${EXECUTION_ENTRY_SUFFIX}`)) {
    text = text.slice(0, -EXECUTION_ENTRY_SUFFIX.length);
  }
  return text.endsWith(EXECUTION_ENTRY_SUFFIX) ? text : `${text}${EXECUTION_ENTRY_SUFFIX}`;
}

export function projectErrorMessage(err: any, fallback: string): string {
  return err?.response?.data?.detail ?? err?.message ?? fallback;
}
