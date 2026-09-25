import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { Node } from "@xyflow/react";

import { ExecutionsApi } from "../../../lib/api";
import { openExecutionStream } from "../../../lib/stream";
import type {
  ExecutionDetail,
  ExecutionLog,
  ExecutionStatus,
  NodeExecution,
} from "../../../lib/types";
import {
  buildNodeConsoleSnapshot,
  isNodeConsoleLog,
  mergeExecutionLogs,
  selectNodeConsoleExecutionDetail,
} from "./nodeObservability";

type ConsoleNodeData = {
  label?: string;
  type?: string;
  config?: Record<string, unknown>;
};

export interface NodeConsolePreviewControllerParams {
  workflowId: number;
  nodes: Node[];
  activeFlowExecutionDetail?: ExecutionDetail | null;
}

const TERMINAL_EXECUTION_STATUSES = new Set<ExecutionStatus>(["success", "failed", "cancelled", "skipped"]);

function isTerminalExecutionStatus(status?: ExecutionStatus | null) {
  return Boolean(status && TERMINAL_EXECUTION_STATUSES.has(status));
}

function consoleNodeLabels(node?: Node | null) {
  const data = node?.data as ConsoleNodeData | undefined;
  const config = data?.config ?? {};
  const nodeLabel = data?.label ?? "Nodo";
  const targetLabel = String(config.target_table ?? "").trim() || "sin tabla";
  const sourceLabel = data?.type === "sparky"
    ? `${String(config.upload_mode ?? "dataframe").toUpperCase()} -> ${targetLabel}`
    : data?.type === "python_script"
      ? "Python script · salida del programa"
      : `${data?.type ?? "nodo"} · logs de ejecución`;
  return { nodeLabel, sourceLabel };
}

export function useNodeConsolePreviewController({
  workflowId,
  nodes,
  activeFlowExecutionDetail,
}: NodeConsolePreviewControllerParams) {
  const qc = useQueryClient();
  const [nodeId, setNodeId] = useState<string | null>(null);
  const [executionId, setExecutionId] = useState<number | null>(null);
  const [status, setStatus] = useState<ExecutionStatus | null>(null);
  const [nodeExecution, setNodeExecution] = useState<NodeExecution | null>(null);
  const [logs, setLogs] = useState<ExecutionLog[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [streamConnected, setStreamConnected] = useState(false);
  const [logError, setLogError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const latestLogIdRef = useRef(0);

  const resetConsoleState = useCallback(() => {
    setNodeId(null);
    setExecutionId(null);
    setStatus(null);
    setNodeExecution(null);
    setLogs([]);
    setLoadingLogs(false);
    setStreamConnected(false);
    setLogError(null);
    latestLogIdRef.current = 0;
  }, []);

  useEffect(() => {
    if (nodeId && !nodes.some((node) => node.id === nodeId)) {
      resetConsoleState();
    }
  }, [nodeId, nodes, resetConsoleState]);

  const recentExecution = useQuery({
    queryKey: ["node-console-recent-execution", workflowId, nodeId],
    queryFn: async (): Promise<ExecutionDetail | null> => {
      if (!nodeId) return null;
      return ExecutionsApi.recentForNode(workflowId, nodeId).catch((error: any) => {
        if (error?.response?.status === 404) return null;
        throw error;
      });
    },
    enabled: Boolean(nodeId),
    staleTime: 0,
    retry: 1,
    // A child of a Super Node may not have its execution row yet when the
    // console opens. Discover it while waiting, then use the pinned stream.
    refetchInterval: nodeId && !executionId ? 1500 : false,
    refetchIntervalInBackground: false,
  });

  const recentExecutionData = recentExecution.data;
  const recentExecutionFetching = recentExecution.isFetching;
  const refetchRecentExecution = recentExecution.refetch;

  useEffect(() => {
    if (!nodeId) {
      setExecutionId(null);
      setStatus(null);
      setNodeExecution(null);
      setLogs([]);
      setLoadingLogs(false);
      setStreamConnected(false);
      setLogError(null);
      return;
    }

    const detail = selectNodeConsoleExecutionDetail(
      nodeId,
      executionId,
      [activeFlowExecutionDetail, recentExecutionData],
    );

    if (!detail) {
      // A newer execution for another canvas node may replace the editor's
      // globally tracked detail. Preserve this console's pinned execution
      // until its own stream/poll reaches a terminal state.
      if (!recentExecutionFetching && !executionId) {
        setExecutionId(null);
        setStatus(null);
        setNodeExecution(null);
      }
      return;
    }

    const matchingNodeExecution = detail.node_executions.find((node) => node.node_key === nodeId) ?? null;
    setExecutionId((current) => {
      if (current !== detail.id) {
        setLogs([]);
        setLogError(null);
        latestLogIdRef.current = 0;
      }
      return detail.id;
    });
    setNodeExecution(matchingNodeExecution);
    setStatus(matchingNodeExecution?.status ?? detail.status ?? null);
  }, [
    activeFlowExecutionDetail,
    executionId,
    nodeId,
    recentExecutionData,
    recentExecutionFetching,
    setExecutionId,
    setLogError,
    setLogs,
    setLoadingLogs,
    setNodeExecution,
    setStatus,
    setStreamConnected,
  ]);

  useEffect(() => {
    if (!nodeId || !executionId) {
      setStreamConnected(false);
      return;
    }

    let cancelled = false;
    const mergeLogs = (incoming: ExecutionLog[]) => {
      if (cancelled) return;
      const filtered = incoming.filter((log) => isNodeConsoleLog(log, nodeId));
      if (!filtered.length) return;
      latestLogIdRef.current = Math.max(
        latestLogIdRef.current,
        ...filtered.map((log) => Number(log.id) || 0),
      );
      setLogs((current) => mergeExecutionLogs(current, filtered));
    };

    setLoadingLogs(true);
    setLogError(null);
    ExecutionsApi.allLogs(executionId, nodeId)
      .then((incomingLogs) => {
        if (!cancelled) mergeLogs(incomingLogs);
      })
      .catch((error: any) => {
        if (!cancelled) {
          setLogError(
            error?.response?.data?.detail ??
              error?.message ??
              "No se pudieron cargar los logs iniciales.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingLogs(false);
      });

    if (isTerminalExecutionStatus(status)) {
      setStreamConnected(false);
      return () => {
        cancelled = true;
      };
    }

    const stream = openExecutionStream(executionId, {
      onLog: (log) => mergeLogs([log]),
      onNode: (node) => {
        if (cancelled || node.node_key !== nodeId) return;
        setNodeExecution(node);
        setStatus(node.status);
      },
      onStatus: (nextStatus) => {
        if (cancelled) return;
        setStatus((current) => {
          if (current && isTerminalExecutionStatus(current)) return current;
          return nextStatus.status;
        });
      },
      onEnd: () => {
        if (cancelled) return;
        setStreamConnected(false);
        qc.invalidateQueries({ queryKey: ["flow-execution-detail", executionId] });
        qc.invalidateQueries({ queryKey: ["workflow-executions", workflowId] });
        qc.invalidateQueries({ queryKey: ["node-console-recent-execution", workflowId, nodeId] });
      },
      onError: () => {
        if (cancelled) return;
        setStreamConnected(false);
        setLogError("Stream de logs desconectado. Puedes actualizar para leer el historial.");
      },
    });
    stream.onopen = () => { if (!cancelled) setStreamConnected(true); };
    return () => {
      cancelled = true;
      stream.close();
      setStreamConnected(false);
    };
  }, [
    executionId,
    nodeId,
    qc,
    setLoadingLogs,
    setLogError,
    setLogs,
    setNodeExecution,
    setStatus,
    setStreamConnected,
    status,
    workflowId,
  ]);

  useEffect(() => {
    if (!nodeId || !executionId || isTerminalExecutionStatus(status)) {
      return undefined;
    }
    let cancelled = false;
    let inFlight = false;

    const syncConsole = () => {
      if (cancelled || inFlight) return;
      inFlight = true;
      Promise.allSettled([
        ExecutionsApi.logs(executionId, latestLogIdRef.current, 500, nodeId),
        ExecutionsApi.get(executionId),
      ])
        .then(([logsResult, detailResult]) => {
          if (cancelled) return;
          if (logsResult.status === "fulfilled") {
            const filtered = logsResult.value.filter((log) => isNodeConsoleLog(log, nodeId));
            if (filtered.length > 0) {
              latestLogIdRef.current = Math.max(
                latestLogIdRef.current,
                ...filtered.map((log) => Number(log.id) || 0),
              );
              setLogs((current) => mergeExecutionLogs(current, filtered));
            }
            setLogError((current) =>
              current?.startsWith("Stream de logs") ? null : current,
            );
          }
          if (detailResult.status === "fulfilled") {
            const detail = detailResult.value;
            const matchingNodeExecution = detail.node_executions.find((node) => node.node_key === nodeId) ?? null;
            setNodeExecution(matchingNodeExecution);
            setStatus(matchingNodeExecution?.status ?? detail.status ?? null);
          }
          if (logsResult.status === "rejected" && detailResult.status === "rejected") {
            setLogError("No se pudo sincronizar la consola en vivo. Intenta actualizar.");
          }
        })
        .finally(() => {
          inFlight = false;
        });
    };

    const initial = window.setTimeout(syncConsole, 250);
    const timer = window.setInterval(syncConsole, 900);
    return () => {
      cancelled = true;
      window.clearTimeout(initial);
      window.clearInterval(timer);
    };
  }, [executionId, nodeId, setLogError, setLogs, setNodeExecution, setStatus, status]);

  const activeNode = useMemo(
    () => nodes.find((node) => node.id === nodeId) ?? null,
    [nodes, nodeId],
  );
  const { nodeLabel, sourceLabel } = useMemo(() => consoleNodeLabels(activeNode), [activeNode]);
  const outputOnly = (activeNode?.data as ConsoleNodeData | undefined)?.type === "python_script";
  const snapshot = useMemo(() => {
    return buildNodeConsoleSnapshot({
      nodeKey: nodeId,
      nodeLabel,
      executionId,
      loading: loadingLogs,
      fetchingRecent: recentExecutionFetching,
      error: logError,
      logs,
      streamConnected,
      status,
      returnCode: nodeExecution?.return_code ?? null,
      outputOnly,
    });
  }, [
    executionId,
    loadingLogs,
    logError,
    logs,
    nodeId,
    nodeLabel,
    nodeExecution?.return_code,
    outputOnly,
    recentExecutionFetching,
    streamConnected,
    status,
  ]);

  useEffect(() => {
    if (!nodeId) return;
    requestAnimationFrame(() => {
      const box = scrollRef.current;
      if (box) box.scrollTop = box.scrollHeight;
    });
  }, [nodeId, scrollRef, snapshot.lines.length]);

  const close = useCallback(() => {
    resetConsoleState();
  }, [resetConsoleState]);

  const open = useCallback((nextNodeId: string) => {
    setNodeId(nextNodeId);
    setExecutionId(null);
    setStatus(null);
    setNodeExecution(null);
    setLogs([]);
    setLoadingLogs(false);
    setStreamConnected(false);
    setLogError(null);
    latestLogIdRef.current = 0;
  }, []);

  const refresh = useCallback(() => {
    if (!nodeId) return;
    if (!executionId) {
      void refetchRecentExecution();
      return;
    }
    setLoadingLogs(true);
    setLogError(null);
    ExecutionsApi.allLogs(executionId, nodeId)
      .then((incomingLogs) => {
        const filtered = incomingLogs.filter((log) => isNodeConsoleLog(log, nodeId));
        if (filtered.length > 0) {
          latestLogIdRef.current = Math.max(...filtered.map((log) => Number(log.id) || 0));
        }
        setLogs((current) => mergeExecutionLogs(current, filtered));
      })
      .catch((error: any) => {
        setLogError(
          error?.response?.data?.detail ??
            error?.message ??
            "No se pudieron actualizar los logs del nodo.",
        );
      })
      .finally(() => setLoadingLogs(false));
    void refetchRecentExecution();
  }, [executionId, nodeId, refetchRecentExecution, setLoadingLogs, setLogError, setLogs]);

  return {
    isOpen: Boolean(nodeId),
    nodeId,
    loadingLogs,
    scrollRef,
    recentExecutionFetching,
    refetchRecentExecution,
    nodeLabel,
    sourceLabel,
    snapshot,
    open,
    close,
    refresh,
  };
}
