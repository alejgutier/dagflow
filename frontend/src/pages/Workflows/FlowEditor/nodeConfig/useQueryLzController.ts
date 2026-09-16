import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { EtlApi, ExecutionsApi, IntegrationConnectionsApi } from "../../../../lib/api";
import { friendlyErrorMessage } from "../../../../lib/errors";
import { openExecutionStream } from "../../../../lib/stream";
import type { EtlPreview, Execution, ExecutionLog, ExecutionStatus, NodeType, QueryLzExplainResult } from "../../../../lib/types";
import {
  activeQueryLzStatement,
  analyzeQueryLzPractices,
  compactQueryLzStatement,
  coerceQueryLzReturnStatementIndex,
  initialQueryLzStatementStates,
  mergeQueryLzStatementEvent,
  parseQueryLzStatementLog,
  queryLzRunStateForActiveStatement,
  queryLzStatementProducesPreviewRows,
  queryLzStatementReturnsRows,
  splitSqlStatementsWithRanges,
  type QueryLzHistoryEntry,
  type QueryLzOutputLoadRequest,
  type QueryLzStatementRange,
  type QueryLzStatementRunState,
  type QueryLzWorkspaceTab,
} from "../components/QueryLzSqlWorkbench";
import { projectErrorMessage } from "./pythonConfig";
import { QUERY_LZ_METADATA_TIMEOUT_SECONDS } from "./queryLzTimeout";
import { normalizeNodeStateForSave } from "./saveConfig";
import type { NodeFormState } from "./types";

type Translate = (es: string, en: string) => string;
type QueryLzResultMode = "preview" | "full";
type RunFromNode = (options?: {
  keepEditorOpen?: boolean;
  stateOverride?: NodeFormState;
  runtimeStateOverride?: NodeFormState;
}) => Promise<Execution> | Execution | void;

interface UseQueryLzControllerArgs {
  open: boolean;
  type: NodeType;
  state: NodeFormState;
  setState: Dispatch<SetStateAction<NodeFormState>>;
  setCfg: (key: string, value: unknown) => void;
  workflowId?: number;
  nodeKey?: string;
  initialSignature: string;
  onRunFromNode?: RunFromNode;
  tr: Translate;
}

export function useQueryLzController({
  open,
  type,
  state,
  setState,
  setCfg,
  workflowId,
  nodeKey,
  initialSignature,
  onRunFromNode,
  tr,
}: UseQueryLzControllerArgs) {
  const qc = useQueryClient();
  const loadedInitialSignature = useRef<string | null>(null);
  const queryLzOutputRequestVersion = useRef(0);
  const queryLzOutputAbortController = useRef<AbortController | null>(null);
  const [queryLzFullscreen, setQueryLzFullscreen] = useState(false);
  const [queryLzExplainResult, setQueryLzExplainResult] = useState<QueryLzExplainResult | null>(null);
  const [queryLzExplainError, setQueryLzExplainError] = useState<string | null>(null);
  const [queryLzRunExecutionId, setQueryLzRunExecutionId] = useState<number | null>(null);
  const [queryLzRunStatus, setQueryLzRunStatus] = useState<ExecutionStatus | null>(null);
  const [queryLzRunTargetNodeKey, setQueryLzRunTargetNodeKey] = useState<string | null>(null);
  const [queryLzRunStatements, setQueryLzRunStatements] = useState<QueryLzStatementRunState[]>([]);
  const [queryLzRunPreparing, setQueryLzRunPreparing] = useState(false);
  const [queryLzRunStreaming, setQueryLzRunStreaming] = useState(false);
  const [queryLzRunStreamError, setQueryLzRunStreamError] = useState<string | null>(null);
  const [queryLzStopping, setQueryLzStopping] = useState(false);
  const [queryLzActiveStatement, setQueryLzActiveStatement] = useState<QueryLzStatementRange | null>(null);
  const [queryLzWorkspaceTab, setQueryLzWorkspaceTab] = useState<QueryLzWorkspaceTab>("editor");
  const [queryLzOutputPreview, setQueryLzOutputPreview] = useState<EtlPreview | null>(null);
  const [queryLzOutputLoading, setQueryLzOutputLoading] = useState(false);
  const [queryLzOutputError, setQueryLzOutputError] = useState<string | null>(null);
  const [queryLzOutputExecutionId, setQueryLzOutputExecutionId] = useState<number | null>(null);

  const queryLzSql = String(state.config.sql ?? "");
  const queryLzConnectionId = Number(state.config.connection_id || 0);
  const queryLzResultMode: QueryLzResultMode =
    String(state.config.result_mode ?? "preview").toLowerCase() === "preview" ? "preview" : "full";
  const queryLzPreviewLimit = Math.max(1, Math.min(1000000, Number(state.config.preview_limit || 10000) || 10000));
  const queryLzFetchBatchSize = Math.max(1000, Math.min(250000, Number(state.config.fetch_batch_size || 50000) || 50000));
  const queryLzMaxPreviewCells = Math.max(
    1000,
    Math.min(100000000, Number(state.config.max_preview_cells || 5000000) || 5000000),
  );
  const queryLzMaxBatchCells = Math.max(
    1000,
    Math.min(50000000, Number(state.config.max_batch_cells || 5000000) || 5000000),
  );

  const queryLzRuntimeState = useQuery({
    queryKey: ["etl-runtime-states", workflowId],
    queryFn: () => EtlApi.state(Number(workflowId)),
    enabled: open && type === "query_lz" && Boolean(workflowId),
    staleTime: 5_000,
    retry: 1,
  });
  const queryLzHistory = useMemo<QueryLzHistoryEntry[]>(
    () =>
      (queryLzRuntimeState.data?.nodes.find((node) => node.node_key === nodeKey)?.history ?? []).filter(
        (item): item is QueryLzHistoryEntry => Boolean(item),
      ),
    [nodeKey, queryLzRuntimeState.data?.nodes],
  );
  const queryLzHistoryError =
    queryLzRuntimeState.isError
      ? friendlyErrorMessage(queryLzRuntimeState.error, tr("No se pudo leer el historial.", "Could not read history."))
      : null;
  const queryLzIssues = useMemo(() => analyzeQueryLzPractices(queryLzSql), [queryLzSql]);
  const canExplainQueryLz = type === "query_lz" && queryLzConnectionId > 0 && queryLzSql.trim().length > 0;
  const queryLzExplain = useMutation({
    mutationFn: () =>
      IntegrationConnectionsApi.explainQueryLz(queryLzConnectionId, {
        sql: queryLzSql,
        timeout_seconds: QUERY_LZ_METADATA_TIMEOUT_SECONDS,
      }),
    onSuccess: (result) => {
      setQueryLzExplainResult(result);
      setQueryLzExplainError(null);
    },
    onError: (error: any) => {
      setQueryLzExplainError(projectErrorMessage(error, "No se pudo ejecutar EXPLAIN."));
    },
  });

  useEffect(() => {
    if (!open || type !== "query_lz") return;
    const isFreshOpen = loadedInitialSignature.current !== initialSignature;
    loadedInitialSignature.current = initialSignature;
    if (!isFreshOpen) return;
    setQueryLzFullscreen(false);
    setQueryLzExplainResult(null);
    setQueryLzExplainError(null);
    setQueryLzRunExecutionId(null);
    setQueryLzRunStatus(null);
    setQueryLzRunTargetNodeKey(null);
    setQueryLzRunStatements([]);
    setQueryLzRunPreparing(false);
    setQueryLzRunStreaming(false);
    setQueryLzRunStreamError(null);
    setQueryLzActiveStatement(null);
    setQueryLzWorkspaceTab("editor");
    setQueryLzOutputPreview(null);
    setQueryLzOutputLoading(false);
    setQueryLzOutputError(null);
    setQueryLzOutputExecutionId(null);
    queryLzOutputAbortController.current?.abort();
    queryLzOutputAbortController.current = null;
    queryLzOutputRequestVersion.current += 1;
  }, [initialSignature, open, type]);

  useEffect(
    () => () => {
      queryLzOutputAbortController.current?.abort();
      queryLzOutputAbortController.current = null;
    },
    [],
  );

  useEffect(() => {
    if (type !== "query_lz") return;
    setQueryLzExplainResult(null);
    setQueryLzExplainError(null);
  }, [queryLzConnectionId, queryLzSql, type]);

  const queryLzStatements = useMemo(() => splitSqlStatementsWithRanges(queryLzSql), [queryLzSql]);
  const queryLzReturnStatementIndex = useMemo(
    () => coerceQueryLzReturnStatementIndex(queryLzSql, state.config.return_statement_index),
    [queryLzSql, state.config.return_statement_index],
  );
  const queryLzStatementPreview = useMemo(
    () =>
      initialQueryLzStatementStates(queryLzSql, queryLzReturnStatementIndex).map((item) => ({
        ...item,
        active: queryLzActiveStatement?.index === item.index,
      })),
    [queryLzActiveStatement?.index, queryLzReturnStatementIndex, queryLzSql],
  );
  const queryLzRunnableSql = (queryLzActiveStatement?.statement ?? queryLzSql).trim();
  const queryLzIsRunning =
    queryLzStopping ||
    queryLzRunPreparing ||
    queryLzRunStreaming ||
    queryLzRunStatus === "pending" ||
    queryLzRunStatus === "running";
  const queryLzVisibleStatements = queryLzRunStatements.length ? queryLzRunStatements : queryLzStatementPreview;
  const canRunQueryLz =
    type === "query_lz" &&
    Boolean(onRunFromNode) &&
    queryLzConnectionId > 0 &&
    queryLzRunnableSql.length > 0 &&
    !queryLzIsRunning;
  const canRunQueryLzBatch =
    type === "query_lz" &&
    Boolean(onRunFromNode) &&
    queryLzConnectionId > 0 &&
    queryLzStatements.length > 0 &&
    !queryLzIsRunning;

  const setQueryLzResultMode = (mode: QueryLzResultMode) => {
    setState((current) => ({
      ...current,
      config: {
        ...current.config,
        result_mode: mode,
        preview_limit: queryLzPreviewLimit,
        fetch_batch_size: queryLzFetchBatchSize,
        max_preview_cells: queryLzMaxPreviewCells,
        max_batch_cells: queryLzMaxBatchCells,
      },
    }));
  };
  const setQueryLzReturnStatementIndex = (index: number) => {
    setCfg("return_statement_index", index);
    if (!queryLzIsRunning) setQueryLzRunStatements([]);
  };
  const loadQueryLzOutputPreview = async (
    nodeKeyOverride?: string | null,
    executionIdOverride?: number | null,
    options: QueryLzOutputLoadRequest & { openOutput?: boolean } = {},
  ) => {
    const openOutput = options.openOutput ?? true;
    const targetNodeKey = String(nodeKeyOverride ?? queryLzRunTargetNodeKey ?? "").trim();
    if (!workflowId || !targetNodeKey) {
      setQueryLzOutputLoading(false);
      setQueryLzOutputError(
        tr(
          "Ejecuta una consulta SELECT/WITH para generar output.",
          "Run a SELECT/WITH statement to generate output.",
        ),
      );
      if (openOutput) setQueryLzWorkspaceTab("output");
      return;
    }
    queryLzOutputAbortController.current?.abort();
    const requestController = new AbortController();
    queryLzOutputAbortController.current = requestController;
    setQueryLzOutputLoading(true);
    setQueryLzOutputError(null);
    const requestVersion = queryLzOutputRequestVersion.current + 1;
    queryLzOutputRequestVersion.current = requestVersion;
    try {
      const preview = await EtlApi.preview({
        workflow_id: workflowId,
        node_key: targetNodeKey,
        node_type: "query_lz",
        config: {
          ...state.config,
          sql: queryLzSql,
          connection_id: queryLzConnectionId || null,
          return_statement_index: queryLzReturnStatementIndex,
        },
        limit: options.limit ?? 250,
        offset: options.offset ?? 0,
        filters: options.filters,
        global_filter: options.globalFilter,
        sort: options.sort,
        include_filtered_count: false,
        column_offset: options.columnOffset ?? 0,
        column_limit: options.columnLimit ?? 40,
        prefer_config: false,
      }, { signal: requestController.signal });
      if (requestVersion !== queryLzOutputRequestVersion.current) return;
      setQueryLzOutputPreview(preview);
      setQueryLzOutputExecutionId(executionIdOverride ?? queryLzRunExecutionId ?? preview.execution_id ?? null);
      if (openOutput) setQueryLzWorkspaceTab("output");
    } catch (error: any) {
      if (requestController.signal.aborted || requestVersion !== queryLzOutputRequestVersion.current) return;
      setQueryLzOutputError(projectErrorMessage(error, tr("No se pudo cargar el output.", "Could not load output.")));
      if (openOutput) setQueryLzWorkspaceTab("output");
    } finally {
      if (requestVersion === queryLzOutputRequestVersion.current) {
        setQueryLzOutputLoading(false);
        if (queryLzOutputAbortController.current === requestController) {
          queryLzOutputAbortController.current = null;
        }
      }
    }
  };
  const setQueryLzSql = (value: string) => {
    setCfg("sql", value);
    setQueryLzExplainResult(null);
    setQueryLzExplainError(null);
    if (!queryLzIsRunning) {
      setQueryLzRunExecutionId(null);
      setQueryLzRunStatus(null);
      setQueryLzRunTargetNodeKey(null);
      setQueryLzRunStatements([]);
      setQueryLzRunStreamError(null);
      setQueryLzWorkspaceTab("editor");
      setQueryLzOutputPreview(null);
      setQueryLzOutputLoading(false);
      setQueryLzOutputError(null);
      setQueryLzOutputExecutionId(null);
      queryLzOutputAbortController.current?.abort();
      queryLzOutputAbortController.current = null;
      queryLzOutputRequestVersion.current += 1;
    }
  };
  const runQueryLzExplain = () => {
    if (!canExplainQueryLz || queryLzExplain.isPending) return;
    queryLzExplain.mutate();
  };
  const stopQueryLzRun = async () => {
    if (!queryLzRunExecutionId || queryLzStopping) return;
    setQueryLzStopping(true);
    setQueryLzRunStreamError(null);
    try {
      await ExecutionsApi.cancel(queryLzRunExecutionId);
      setQueryLzRunStatus("cancelled");
      setQueryLzRunStreaming(false);
      setQueryLzRunStatements((current) => {
        const base = current.length ? current : queryLzStatementPreview;
        return base.map((item) =>
          item.status === "running" || item.status === "waiting"
            ? {
                ...item,
                status: "cancelled",
                message: tr("Cancelado por el usuario.", "Cancelled by the user."),
                updatedAt: Date.now(),
              }
            : item,
        );
      });
      qc.invalidateQueries({ queryKey: ["execution", queryLzRunExecutionId] });
      qc.invalidateQueries({ queryKey: ["execution", queryLzRunExecutionId, "logs"] });
      qc.invalidateQueries({ queryKey: ["workflow-executions", workflowId] });
      qc.invalidateQueries({ queryKey: ["etl-runtime-states", workflowId] });
    } catch (error: any) {
      setQueryLzRunStreamError(
        error?.response?.data?.detail ??
          error?.message ??
          tr("No se pudo detener la ejecución SQL.", "Could not stop the SQL run."),
      );
    } finally {
      setQueryLzStopping(false);
    }
  };
  const resetQueryRunState = () => {
    setQueryLzRunExecutionId(null);
    setQueryLzRunStatus("pending");
    setQueryLzRunTargetNodeKey(null);
    setQueryLzRunStreaming(false);
    setQueryLzRunStreamError(null);
    setQueryLzWorkspaceTab("editor");
    setQueryLzOutputPreview(null);
    setQueryLzOutputLoading(false);
    setQueryLzOutputError(null);
    setQueryLzOutputExecutionId(null);
    queryLzOutputAbortController.current?.abort();
    queryLzOutputAbortController.current = null;
    queryLzOutputRequestVersion.current += 1;
    setQueryLzRunPreparing(true);
  };
  const startQueryExecution = async ({
    displayStatements,
    persistedReturnIndex,
    runtimeSql,
    runtimeReturnIndex,
    runtimeFlags,
  }: {
    displayStatements: QueryLzStatementRunState[];
    persistedReturnIndex: number | null;
    runtimeSql: string;
    runtimeReturnIndex: number | null;
    runtimeFlags: Record<string, unknown>;
  }) => {
    if (!onRunFromNode || queryLzRunPreparing || queryLzIsRunning) return;
    setQueryLzRunStatements(displayStatements);
    resetQueryRunState();
    try {
      const nextState = normalizeNodeStateForSave(
        {
          ...state,
          config: {
            ...state.config,
            sql: queryLzSql,
            connection_id: queryLzConnectionId || null,
            return_statement_index: persistedReturnIndex,
          },
        },
        type,
      );
      const runtimeState = normalizeNodeStateForSave(
        {
          ...state,
          config: {
            ...state.config,
            sql: runtimeSql,
            connection_id: queryLzConnectionId || null,
            return_statement_index: runtimeReturnIndex,
            ...runtimeFlags,
          },
        },
        type,
      );
      setState(nextState);
      const execution = await onRunFromNode({
        keepEditorOpen: true,
        stateOverride: nextState,
        runtimeStateOverride: runtimeState,
      });
      const executionResult = execution as Execution | undefined;
      const executionId = executionResult?.id ?? null;
      const targetNodeKey =
        String(
          executionResult?.run_config?.target_node_key ??
            executionResult?.run_config?.node_key ??
            "",
        ).trim() || null;
      if (!executionId) {
        setQueryLzRunStatus("failed");
        setQueryLzRunStreamError(tr("No se recibió identificador de ejecución.", "No execution id was returned."));
        return;
      }
      setQueryLzRunExecutionId(executionId);
      setQueryLzRunStatus(executionResult?.status ?? "pending");
      setQueryLzRunTargetNodeKey(targetNodeKey);
    } catch (error: any) {
      setQueryLzRunStatus("failed");
      setQueryLzRunStreamError(
        error?.response?.data?.detail ??
          error?.message ??
          tr("No se pudo iniciar la ejecución SQL.", "Could not start the SQL run."),
      );
      setQueryLzRunStatements((current) =>
        current.map((item, index) =>
          index === 0 ? { ...item, status: "failed", message: tr("No se pudo iniciar.", "Could not start.") } : item,
        ),
      );
    } finally {
      setQueryLzRunPreparing(false);
    }
  };
  const runQueryLzFromEditor = async () => {
    const activeStatement = queryLzActiveStatement ?? activeQueryLzStatement(queryLzSql, queryLzSql.length);
    if (!activeStatement?.statement.trim()) {
      setQueryLzRunStreamError(tr("Escribe al menos una sentencia SQL antes de ejecutar.", "Write at least one SQL statement before running."));
      return;
    }
    const activeReturnsRows = queryLzStatementReturnsRows(activeStatement.statement);
    await startQueryExecution({
      displayStatements: [
        {
          ...queryLzRunStateForActiveStatement(activeStatement),
          status: "running",
          returning: activeReturnsRows,
        },
      ],
      persistedReturnIndex: queryLzReturnStatementIndex,
      runtimeSql: activeStatement.statement,
      runtimeReturnIndex: activeReturnsRows ? 1 : null,
      runtimeFlags: {
        dagflow_query_lz_active_statement_index: activeStatement.index,
        dagflow_query_lz_inline_run: true,
      },
    });
  };
  const runQueryLzScratchSqlFromEditor = async (scratchSql: string, sourceStatementIndex?: number | null) => {
    const sql = scratchSql.trim();
    if (!sql) {
      setQueryLzRunStreamError(tr("No hay SQL temporal para ejecutar.", "There is no scratch SQL to run."));
      return;
    }
    const displayIndex =
      Number.isFinite(Number(sourceStatementIndex)) && Number(sourceStatementIndex) > 0
        ? Number(sourceStatementIndex)
        : 1;
    const producesPreviewRows = queryLzStatementProducesPreviewRows(sql);
    await startQueryExecution({
      displayStatements: [
        {
          index: displayIndex,
          total: Math.max(displayIndex, queryLzStatements.length || 1),
          status: "running",
          statement: compactQueryLzStatement(sql),
          active: true,
          returnsRows: producesPreviewRows,
          returning: producesPreviewRows,
        },
      ],
      persistedReturnIndex: queryLzReturnStatementIndex,
      runtimeSql: sql,
      runtimeReturnIndex: producesPreviewRows ? 1 : null,
      runtimeFlags: {
        dagflow_query_lz_inline_run: true,
        dagflow_query_lz_scratch_run: true,
        dagflow_query_lz_allow_non_cacheable_result: true,
      },
    });
  };
  const runQueryLzBatchFromEditor = async () => {
    const statements = splitSqlStatementsWithRanges(queryLzSql);
    if (!statements.length) {
      setQueryLzRunStreamError(tr("Escribe al menos una sentencia SQL antes de ejecutar.", "Write at least one SQL statement before running."));
      return;
    }
    const selectedReturnIndex = queryLzReturnStatementIndex ?? coerceQueryLzReturnStatementIndex(queryLzSql, null);
    await startQueryExecution({
      displayStatements: initialQueryLzStatementStates(queryLzSql, selectedReturnIndex).map((item, index) => ({
        ...item,
        status: index === 0 ? "running" : item.status,
      })),
      persistedReturnIndex: selectedReturnIndex,
      runtimeSql: queryLzSql,
      runtimeReturnIndex: selectedReturnIndex,
      runtimeFlags: { dagflow_query_lz_batch_run: true },
    });
  };

  useEffect(() => {
    if (!open || type !== "query_lz" || !queryLzRunExecutionId) return;
    let cancelled = false;
    const fallback = initialQueryLzStatementStates(queryLzSql, queryLzReturnStatementIndex);
    const applyLog = (log: ExecutionLog) => {
      if (queryLzRunTargetNodeKey && log.node_key && log.node_key !== queryLzRunTargetNodeKey) return;
      const event = parseQueryLzStatementLog(log);
      if (!event) return;
      setQueryLzRunStatements((current) => mergeQueryLzStatementEvent(current, event, fallback));
    };

    setQueryLzRunStreamError(null);
    ExecutionsApi.logs(queryLzRunExecutionId, 0, 1000)
      .then((logs) => {
        if (cancelled) return;
        logs.forEach(applyLog);
      })
      .catch((error: any) => {
        if (!cancelled) {
          setQueryLzRunStreamError(
            error?.response?.data?.detail ??
              error?.message ??
              tr("No se pudieron cargar los logs iniciales.", "Could not load initial logs."),
          );
        }
      });

    const stream = openExecutionStream(queryLzRunExecutionId, {
      onLog: applyLog,
      onNode: (node) => {
        if (node.node_key === queryLzRunTargetNodeKey || !queryLzRunTargetNodeKey) {
          setQueryLzRunStatus(node.status);
        }
      },
      onStatus: (status) => setQueryLzRunStatus(status.status),
      onEnd: () => {
        setQueryLzRunStreaming(false);
        qc.invalidateQueries({ queryKey: ["execution", queryLzRunExecutionId] });
        qc.invalidateQueries({ queryKey: ["execution", queryLzRunExecutionId, "logs"] });
        qc.invalidateQueries({ queryKey: ["etl-runtime-states", workflowId] });
      },
      onError: () => {
        setQueryLzRunStreaming(false);
        setQueryLzRunStreamError(
          tr(
            "Stream de ejecución desconectado. Puedes revisar el historial si la consulta sigue corriendo.",
            "Execution stream disconnected. You can check history if the query is still running.",
          ),
        );
      },
    });
    setQueryLzRunStreaming(true);
    return () => {
      cancelled = true;
      stream.close();
      setQueryLzRunStreaming(false);
    };
  }, [
    open,
    queryLzRunExecutionId,
    queryLzRunTargetNodeKey,
    queryLzReturnStatementIndex,
    queryLzSql,
    qc,
    type,
    workflowId,
  ]);

  useEffect(() => {
    if (type !== "query_lz" || !queryLzRunExecutionId || !queryLzRunTargetNodeKey) return;
    if (queryLzOutputExecutionId === queryLzRunExecutionId) return;
    if (queryLzRunStatus !== "success") return;
    const hasReturningSuccess = queryLzRunStatements.some((item) => item.returnsRows && item.status === "success");
    if (!hasReturningSuccess) return;
    void loadQueryLzOutputPreview(queryLzRunTargetNodeKey, queryLzRunExecutionId, { openOutput: true });
  }, [
    queryLzOutputExecutionId,
    queryLzRunExecutionId,
    queryLzRunStatements,
    queryLzRunStatus,
    queryLzRunTargetNodeKey,
    type,
  ]);

  return {
    queryLzSql,
    setQueryLzSql,
    queryLzConnectionId,
    queryLzResultMode,
    queryLzPreviewLimit,
    queryLzMaxPreviewCells,
    setQueryLzResultMode,
    queryLzIssues,
    queryLzExplainResult,
    setQueryLzExplainResult,
    queryLzExplainError,
    setQueryLzExplainError,
    queryLzExplainPending: queryLzExplain.isPending,
    runQueryLzExplain,
    canExplainQueryLz,
    runQueryLzFromEditor,
    runQueryLzBatchFromEditor,
    runQueryLzScratchSqlFromEditor,
    stopQueryLzRun,
    canRunQueryLz,
    canRunQueryLzBatch,
    queryLzRunExecutionId,
    queryLzIsRunning,
    queryLzStopping,
    queryLzRunStatus,
    queryLzVisibleStatements,
    queryLzRunStreamError,
    queryLzReturnStatementIndex,
    setQueryLzReturnStatementIndex,
    queryLzWorkspaceTab,
    setQueryLzWorkspaceTab,
    queryLzHistory,
    queryLzHistoryLoading: queryLzRuntimeState.isLoading || queryLzRuntimeState.isFetching,
    queryLzHistoryError,
    queryLzOutputPreview,
    queryLzOutputLoading,
    queryLzOutputError,
    queryLzOutputExecutionId,
    loadQueryLzOutputPreview,
    queryLzRunTargetNodeKey,
    queryLzFullscreen,
    setQueryLzFullscreen,
    setQueryLzActiveStatement,
  };
}
