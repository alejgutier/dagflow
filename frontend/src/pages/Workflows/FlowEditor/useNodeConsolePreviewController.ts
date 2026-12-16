import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Node } from "@xyflow/react";

import { ExecutionsApi } from "../../../lib/api";
import { openExecutionStream } from "../../../lib/stream";
import type { ExecutionDetail, ExecutionLog, ExecutionStatus, NodeExecution } from "../../../lib/types";
import { mergeNodeExecution } from "./executionState";
import { buildNodeConsoleSnapshot, isNodeConsoleLog, mergeExecutionLogs, selectNodeConsoleExecutionDetail } from "./nodeObservability";

type ConsoleNodeData = {
  label?: string;
  type?: string;
  config?: Record<string, unknown>;
};

interface NodeConsolePreviewControllerParams {
  workflowId: number;
  nodes: Node[];
  activeFlowExecutionDetail?: ExecutionDetail | null;
}

interface ConsoleRun {
  id: number;
  node: NodeExecution | null;
  status: ExecutionStatus;
  stateVersion?: number;
}

const LOG_PAGE_SIZE = 500;
const LOG_FLUSH_INTERVAL_MS = 40;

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
  const [run, setRun] = useState<ConsoleRun | null>(null);
  const [liveLogs, setLiveLogs] = useState<ExecutionLog[]>([]);
  const [streamConnected, setStreamConnected] = useState(false);
  const [logError, setLogError] = useState<string | null>(null);
  const syncRef = useRef<(() => void) | null>(null);
  const executionId = run?.id ?? null;

  const open = useCallback((nextNodeId: string | null) => {
    setNodeId(nextNodeId);
    setRun(null);
    setLiveLogs([]);
    setStreamConnected(false);
    setLogError(null);
  }, []);

  useEffect(() => {
    if (nodeId && !nodes.some((node) => node.id === nodeId)) open(null);
  }, [nodeId, nodes, open]);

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
    // A child of a Super Node may not have its execution row when the console opens.
    refetchInterval: nodeId && !executionId ? 1500 : false,
    refetchIntervalInBackground: false,
  });

  const applyDetail = useCallback((detail: ExecutionDetail) => {
    const incoming = detail.node_executions.find((node) => node.node_key === nodeId) ?? null;
    setRun((current) => {
      if (current && current.id > detail.id) return current;
      const sameRun = current?.id === detail.id;
      const previousNode = sameRun ? current.node : null;
      const aggregate = sameRun && (current.stateVersion ?? 0) > (detail.state_version ?? 0) ? current : {
        status: detail.status, stateVersion: detail.state_version,
      };
      return {
        id: detail.id,
        node: previousNode && incoming ? mergeNodeExecution(previousNode, incoming) : incoming ?? previousNode,
        status: aggregate.status,
        stateVersion: aggregate.stateVersion,
      };
    });
  }, [nodeId]);

  useEffect(() => {
    if (!nodeId) return;
    const detail = selectNodeConsoleExecutionDetail(nodeId, executionId, [activeFlowExecutionDetail, recentExecution.data]);
    if (detail) applyDetail(detail);
  }, [activeFlowExecutionDetail, applyDetail, executionId, nodeId, recentExecution.data]);

  const history = useInfiniteQuery({
    queryKey: ["node-console-history", executionId, nodeId],
    enabled: Boolean(executionId && nodeId),
    initialPageParam: undefined as number | undefined,
    queryFn: ({ pageParam, signal }) => ExecutionsApi.logPage(executionId!, {
      before_id: pageParam,
      node_key: nodeId!,
      limit: LOG_PAGE_SIZE,
    }, signal),
    getNextPageParam: (lastPage) => lastPage.has_more ? lastPage.before_id ?? undefined : undefined,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });
  const firstPage = history.data?.pages[0];
  const streamCursor = firstPage?.logs.at(-1)?.id ?? 0;
  const historyReady = Boolean(firstPage || history.isError);

  useEffect(() => {
    setLiveLogs([]);
    setStreamConnected(false);
    setLogError(null);
    if (!nodeId || !executionId || !historyReady) return;

    const abort = new AbortController();
    const { signal } = abort;
    let flushTimer: number | null = null;
    let pending: ExecutionLog[] = [];
    let syncedLogId = streamCursor;
    let syncing = false;
    let connected = false;
    let ended = false;

    const appendLogs = (incoming: ExecutionLog[]) => {
      if (signal.aborted) return;
      for (const log of incoming) {
        if (log.id > streamCursor && isNodeConsoleLog(log, nodeId)) pending.push(log);
      }
      if (pending.length && flushTimer === null) {
        flushTimer = window.setTimeout(() => {
          const batch = pending;
          pending = [];
          flushTimer = null;
          setLiveLogs((current) => mergeExecutionLogs(current, batch));
        }, LOG_FLUSH_INTERVAL_MS);
      }
    };

    const syncStatus = () => ExecutionsApi.get(executionId, signal).then((detail) => {
      if (!signal.aborted) applyDetail(detail);
    });

    const sync = () => {
      if (signal.aborted || syncing) return;
      syncing = true;
      // A slow or busy log page should not hold the node state back.
      const details = syncStatus();
      const tail = async () => {
        while (!signal.aborted) {
          const rows = await ExecutionsApi.logs(executionId, syncedLogId, LOG_PAGE_SIZE, nodeId, signal);
          appendLogs(rows);
          const last = rows.at(-1)?.id ?? syncedLogId;
          if (last <= syncedLogId) break;
          syncedLogId = last;
          if (rows.length < LOG_PAGE_SIZE) break;
        }
      };
      void Promise.allSettled([details, tail()]).then(([result, logs]) => {
        if (!signal.aborted) {
          setLogError(result.status === "rejected" && logs.status === "rejected"
            ? "No se pudo sincronizar la consola en vivo. Intenta actualizar."
            : null);
        }
        syncing = false;
      });
    };

    syncRef.current = sync;
    const stream = openExecutionStream(executionId, {
      onLog: (log) => appendLogs([log]),
      onNode: (node) => {
        if (signal.aborted || node.node_key !== nodeId) return;
        setRun((current) => current?.id === executionId ? {
          ...current,
          node: current.node ? mergeNodeExecution(current.node, node) : node,
        } : current);
      },
      onStatus: (status) => {
        if (signal.aborted) return;
        setRun((current) => current?.id === executionId && (current.stateVersion ?? 0) <= (status.state_version ?? 0)
          ? { ...current, status: status.status, stateVersion: status.state_version }
          : current);
      },
      onEnd: () => {
        if (signal.aborted) return;
        // A connected stream drains the output before sending end.
        if (connected) void syncStatus().catch(() => undefined);
        else sync();
        ended = true;
        connected = false;
        setStreamConnected(false);
        void qc.invalidateQueries({ queryKey: ["workflow-executions", workflowId] });
        void qc.invalidateQueries({ queryKey: ["node-console-recent-execution", workflowId, nodeId] });
      },
      onError: () => {
        if (signal.aborted) return;
        connected = false;
        setStreamConnected(false);
        sync();
      },
    }, streamCursor);
    stream.onopen = () => {
      if (signal.aborted) return;
      connected = true;
      setStreamConnected(true);
      sync();
    };
    const timer = window.setInterval(() => {
      if (!connected && !ended) sync();
    }, 900);

    return () => {
      abort.abort();
      stream.close();
      window.clearInterval(timer);
      if (flushTimer !== null) window.clearTimeout(flushTimer);
      syncRef.current = null;
    };
  }, [applyDetail, executionId, historyReady, nodeId, qc, streamCursor, workflowId]);

  const logs = useMemo(() => {
    const older = history.data?.pages.slice().reverse().flatMap((page) => page.logs) ?? [];
    return mergeExecutionLogs(older, liveLogs);
  }, [history.data, liveLogs]);
  const activeNode = nodes.find((node) => node.id === nodeId);
  const { nodeLabel, sourceLabel } = consoleNodeLabels(activeNode);
  const outputOnly = (activeNode?.data as ConsoleNodeData | undefined)?.type === "python_script";
  const status = run?.node?.status ?? run?.status ?? null;
  const returnCode = run?.node?.return_code;
  const loadingLogs = Boolean(executionId && history.isPending);
  const displayedError = logError ?? (history.isError ? "No se pudieron cargar los logs del nodo." : null);
  const snapshot = useMemo(() => buildNodeConsoleSnapshot({
    nodeKey: nodeId,
    nodeLabel,
    executionId,
    loading: loadingLogs,
    fetchingRecent: recentExecution.isFetching,
    error: displayedError,
    logs,
    streamConnected,
    status,
    returnCode,
    outputOnly,
  }), [displayedError, executionId, loadingLogs, logs, nodeId, nodeLabel, outputOnly, recentExecution.isFetching, returnCode, status, streamConnected]);

  const refresh = () => {
    if (syncRef.current) syncRef.current();
    void recentExecution.refetch();
    if (history.isError) void history.refetch();
  };

  return {
    isOpen: Boolean(nodeId),
    loadingLogs,
    recentExecutionFetching: recentExecution.isFetching,
    nodeLabel,
    sourceLabel,
    snapshot,
    hasOlderLogs: history.hasNextPage,
    loadingOlderLogs: history.isFetchingNextPage,
    loadOlderLogs: () => void history.fetchNextPage(),
    open,
    close: () => open(null),
    refresh,
  };
}
