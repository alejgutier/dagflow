import { NodeConnectionCheck, NodeVariableCheck } from "./NodeDependencyCheck";
import { Clock3, Minimize2 } from "lucide-react";

import type {
  EtlPreview,
  ExecutionStatus,
  IntegrationConnection,
  QueryLzExplainResult,
  QueryLzPracticeIssue,
} from "../../../../lib/types";
import type { NodeFormState } from "../nodeConfig/types";
import {
  QUERY_LZ_MAX_TIMEOUT_MINUTES,
  QUERY_LZ_METADATA_TIMEOUT_SECONDS,
  queryLzTimeoutEnabled,
  queryLzTimeoutMinutes,
} from "../nodeConfig/queryLzTimeout";
import { QueryLzResultModeControl } from "./QueryLzResultModeControl";
import {
  QueryLzSqlWorkbench,
  downloadQueryLzSql,
  type QueryLzHistoryEntry,
  type QueryLzOutputLoadRequest,
  type QueryLzStatementRange,
  type QueryLzStatementRunState,
  type QueryLzWorkspaceTab,
} from "./QueryLzSqlWorkbench";

type Translate = (es: string, en: string) => string;
type QueryLzResultMode = "preview" | "full";

interface QueryLzConfigProps {
  state: NodeFormState;
  setCfg: (key: string, value: unknown) => void;
  tr: Translate;
  impalaConnections: IntegrationConnection[];
  queryLzSql: string;
  setQueryLzSql: (value: string) => void;
  queryLzConnectionId: number;
  queryLzResultMode: QueryLzResultMode;
  queryLzPreviewLimit: number;
  queryLzMaxPreviewCells: number;
  setQueryLzResultMode: (mode: QueryLzResultMode) => void;
  queryLzIssues: QueryLzPracticeIssue[];
  queryLzExplainResult: QueryLzExplainResult | null;
  setQueryLzExplainResult: (result: QueryLzExplainResult | null) => void;
  queryLzExplainError: string | null;
  setQueryLzExplainError: (error: string | null) => void;
  queryLzExplainPending: boolean;
  runQueryLzExplain: () => void;
  canExplainQueryLz: boolean;
  runQueryLzFromEditor: () => void | Promise<void>;
  runQueryLzBatchFromEditor: () => void | Promise<void>;
  runQueryLzScratchSqlFromEditor: (sql: string, statementIndex?: number | null) => void | Promise<void>;
  stopQueryLzRun: () => void | Promise<void>;
  canRunQueryLz: boolean;
  canRunQueryLzBatch: boolean;
  queryLzRunExecutionId: number | null;
  queryLzIsRunning: boolean;
  queryLzStopping: boolean;
  queryLzRunStatus: ExecutionStatus | null;
  queryLzVisibleStatements: QueryLzStatementRunState[];
  queryLzRunStreamError: string | null;
  queryLzReturnStatementIndex: number | null;
  setQueryLzReturnStatementIndex: (index: number) => void;
  queryLzWorkspaceTab: QueryLzWorkspaceTab;
  setQueryLzWorkspaceTab: (tab: QueryLzWorkspaceTab) => void;
  queryLzHistory: QueryLzHistoryEntry[];
  queryLzHistoryLoading: boolean;
  queryLzHistoryError: string | null;
  queryLzOutputPreview: EtlPreview | null;
  queryLzOutputLoading: boolean;
  queryLzOutputError: string | null;
  queryLzOutputExecutionId: number | null;
  loadQueryLzOutputPreview: (
    nodeKey?: string | null,
    executionId?: number | null,
    options?: QueryLzOutputLoadRequest & { openOutput?: boolean },
  ) => void | Promise<void>;
  queryLzRunTargetNodeKey: string | null;
  queryLzFullscreen: boolean;
  setQueryLzFullscreen: (open: boolean) => void;
  setQueryLzActiveStatement: (statement: QueryLzStatementRange | null) => void;
}

export function QueryLzConfig({
  state,
  setCfg,
  tr,
  impalaConnections,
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
  queryLzExplainPending,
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
  queryLzHistoryLoading,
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
}: QueryLzConfigProps) {
  const timeoutEnabled = queryLzTimeoutEnabled(state.config);
  const timeoutMinutes = queryLzTimeoutMinutes(state.config);
  const renderQueryLzResultModeControl = (compact = false) => (
    <QueryLzResultModeControl
      compact={compact}
      resultMode={queryLzResultMode}
      previewLimit={queryLzPreviewLimit}
      maxPreviewCells={queryLzMaxPreviewCells}
      onModeChange={setQueryLzResultMode}
      onPreviewLimitChange={(limit) => setCfg("preview_limit", limit)}
      tr={tr}
    />
  );

  return (
  <>
    <div>
      <label className="label">{tr("Conexión Impala ODBC", "Impala ODBC connection")}</label>
      <select data-config-field="connection_id"
        className="input mt-1"
        value={(state.config.connection_id as number | null) ?? ""}
        onChange={(e) => {
          setCfg("connection_id", e.target.value ? Number(e.target.value) : null);
          setQueryLzExplainResult(null);
          setQueryLzExplainError(null);
        }}
      >
        <option value="">{tr("— Selecciona una conexión —", "— Select a connection —")}</option>
        {impalaConnections.map((connection) => (
          <option key={connection.id} value={connection.id}>
            {connection.name} · {(connection.config?.dsn as string) || connection.tenant_id}
          </option>
        ))}
      </select>
      <NodeConnectionCheck id={state.config.connection_id} />
      {impalaConnections.length === 0 && (
        <div className="helper">
          {tr("Crea primero una conexión Impala ODBC en la sección Conexiones.", "Create an Impala ODBC connection in Connections first.")}
        </div>
      )}
    </div>
    {renderQueryLzResultModeControl(false)}
    <div className="rounded-xl border border-line bg-bg-hover/25 p-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            className="mt-1 h-4 w-4 shrink-0 accent-amber-600"
            checked={timeoutEnabled}
            onChange={(event) => setCfg("query_timeout_enabled", event.target.checked)}
          />
          <span className="min-w-0">
            <span className="flex items-center gap-2 text-sm font-semibold text-ink-primary">
              <Clock3 className="h-4 w-4 text-amber-600" />
              {tr("Cancelar consultas largas automáticamente", "Automatically cancel long-running queries")}
            </span>
            <span className="mt-1 block text-xs leading-relaxed text-ink-muted">
              {tr(
                "Si una sentencia supera este tiempo, Dagflow cancela la operación ODBC y evita publicar resultados incompletos.",
                "If a statement exceeds this time, Dagflow cancels the ODBC operation and avoids publishing incomplete results.",
              )}
            </span>
          </span>
        </label>
        <label className="w-full sm:w-44">
          <span className="label">{tr("Límite (minutos)", "Limit (minutes)")}</span>
          <input
            type="number"
            min={1}
            max={QUERY_LZ_MAX_TIMEOUT_MINUTES}
            step={1}
            className="input-mono mt-1 w-full"
            value={state.config.query_timeout_minutes === "" ? "" : timeoutMinutes}
            disabled={!timeoutEnabled}
            onChange={(event) => {
              if (event.target.value === "") {
                setCfg("query_timeout_minutes", "");
                return;
              }
              const minutes = Number(event.target.value);
              if (Number.isFinite(minutes)) {
                setCfg(
                  "query_timeout_minutes",
                  Math.max(1, Math.min(QUERY_LZ_MAX_TIMEOUT_MINUTES, Math.trunc(minutes))),
                );
              }
            }}
            onBlur={() => setCfg("query_timeout_minutes", timeoutMinutes)}
          />
          <span className="mt-1 block text-[11px] text-ink-muted">
            {timeoutEnabled
              ? tr(`Cancelación a los ${timeoutMinutes} min.`, `Cancellation after ${timeoutMinutes} min.`)
              : tr("Sin cancelación automática.", "No automatic cancellation.")}
          </span>
        </label>
      </div>
    </div>
    {!queryLzFullscreen && (
      <div data-config-field="sql">
        <NodeVariableCheck value={queryLzSql} />
        <QueryLzSqlWorkbench
        value={queryLzSql}
        onChange={setQueryLzSql}
        connectionId={queryLzConnectionId}
        timeoutSeconds={QUERY_LZ_METADATA_TIMEOUT_SECONDS}
        issues={queryLzIssues}
        explainResult={queryLzExplainResult}
        explainError={queryLzExplainError}
        explaining={queryLzExplainPending}
        onExplain={runQueryLzExplain}
        canExplain={canExplainQueryLz}
        onExportSql={() => downloadQueryLzSql(queryLzSql)}
	                onRun={() => void runQueryLzFromEditor()}
	                onRunBatch={() => void runQueryLzBatchFromEditor()}
	                onRunScratchSql={(sql, statementIndex) => void runQueryLzScratchSqlFromEditor(sql, statementIndex)}
        onStop={() => void stopQueryLzRun()}
	                canRun={canRunQueryLz}
        canRunBatch={canRunQueryLzBatch}
        canStop={Boolean(queryLzRunExecutionId && queryLzIsRunning)}
        stopping={queryLzStopping}
        running={queryLzIsRunning}
        runStatus={queryLzRunStatus}
        statementStates={queryLzVisibleStatements}
        streamError={queryLzRunStreamError}
        returnStatementIndex={queryLzReturnStatementIndex}
        onReturnStatementChange={setQueryLzReturnStatementIndex}
        workspaceTab={queryLzWorkspaceTab}
        onWorkspaceTabChange={setQueryLzWorkspaceTab}
        history={queryLzHistory}
        historyLoading={queryLzHistoryLoading}
        historyError={queryLzHistoryError}
        outputPreview={queryLzOutputPreview}
        outputLoading={queryLzOutputLoading}
        outputError={queryLzOutputError}
        outputExecutionId={queryLzOutputExecutionId}
        onRefreshOutput={(request) =>
          void loadQueryLzOutputPreview(queryLzRunTargetNodeKey, queryLzRunExecutionId, request)
        }
        fullscreen={false}
        onToggleFullscreen={() => setQueryLzFullscreen(true)}
        onActiveStatementChange={setQueryLzActiveStatement}
      />
      </div>
    )}
	            <div className="helper">
	              {tr(
	                "Puedes ejecutar SQL Impala completo: WITH/SELECT, EXPLAIN, DESCRIBE, SHOW, ALTER, CREATE, INSERT, DROP y mantenimiento. La estrella define cuál SELECT/WITH queda como cache Parquet para nodos posteriores; SHOW/DESCRIBE/EXPLAIN se muestran como resultado exploratorio cuando son el resultado principal.",
	                "You can run full Impala SQL: WITH/SELECT, EXPLAIN, DESCRIBE, SHOW, ALTER, CREATE, INSERT, DROP, and maintenance statements. The star defines which SELECT/WITH becomes the downstream Parquet cache; SHOW/DESCRIBE/EXPLAIN are shown as exploratory output when they are the main result.",
	              )}
	            </div>
    {queryLzFullscreen && (
      <div className="fixed inset-0 z-[90] bg-slate-950/80 p-4 backdrop-blur-sm">
        <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-xl border border-line bg-bg-base p-3 shadow-2xl">
          <div className="mb-3 flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
            <div className="min-w-0">
              <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-ink-muted">
                Query LZ
              </div>
              <div className="truncate text-sm font-semibold text-ink-primary">
                {tr("Editor SQL Impala", "Impala SQL editor")}
              </div>
            </div>
            <label className="min-w-[16rem] flex-1 max-w-sm">
              <span className="sr-only">{tr("Conexión Impala ODBC", "Impala ODBC connection")}</span>
              <select data-config-field="connection_id"
                className="input h-9 w-full text-sm"
                value={(state.config.connection_id as number | null) ?? ""}
                onChange={(event) => {
                  setCfg("connection_id", event.target.value ? Number(event.target.value) : null);
                  setQueryLzExplainResult(null);
                  setQueryLzExplainError(null);
                }}
                title={tr("Conexión Impala ODBC", "Impala ODBC connection")}
                aria-label={tr("Conexión Impala ODBC", "Impala ODBC connection")}
              >
                <option value="">{tr("Selecciona conexión ODBC", "Select ODBC connection")}</option>
                {impalaConnections.map((connection) => (
                  <option key={connection.id} value={connection.id}>
                    {connection.name} · {(connection.config?.dsn as string) || connection.tenant_id}
                  </option>
                ))}
              </select>
              <NodeConnectionCheck id={state.config.connection_id} />
            </label>
            {renderQueryLzResultModeControl(true)}
            <button
              type="button"
              className="btn-primary ml-auto"
              onClick={() => setQueryLzFullscreen(false)}
            >
              <Minimize2 className="h-4 w-4" />
              {tr("Salir", "Exit")}
            </button>
          </div>
          <div className="min-h-0 flex-1">
            <NodeVariableCheck value={queryLzSql} />
            <QueryLzSqlWorkbench
              value={queryLzSql}
              onChange={setQueryLzSql}
              connectionId={queryLzConnectionId}
              timeoutSeconds={QUERY_LZ_METADATA_TIMEOUT_SECONDS}
              issues={queryLzIssues}
              explainResult={queryLzExplainResult}
              explainError={queryLzExplainError}
              explaining={queryLzExplainPending}
              onExplain={runQueryLzExplain}
              canExplain={canExplainQueryLz}
              onExportSql={() => downloadQueryLzSql(queryLzSql)}
	                      onRun={() => void runQueryLzFromEditor()}
	                      onRunBatch={() => void runQueryLzBatchFromEditor()}
	                      onRunScratchSql={(sql, statementIndex) => void runQueryLzScratchSqlFromEditor(sql, statementIndex)}
              onStop={() => void stopQueryLzRun()}
	                      canRun={canRunQueryLz}
              canRunBatch={canRunQueryLzBatch}
              canStop={Boolean(queryLzRunExecutionId && queryLzIsRunning)}
              stopping={queryLzStopping}
              running={queryLzIsRunning}
              runStatus={queryLzRunStatus}
              statementStates={queryLzVisibleStatements}
              streamError={queryLzRunStreamError}
              returnStatementIndex={queryLzReturnStatementIndex}
              onReturnStatementChange={setQueryLzReturnStatementIndex}
              workspaceTab={queryLzWorkspaceTab}
              onWorkspaceTabChange={setQueryLzWorkspaceTab}
              history={queryLzHistory}
              historyLoading={queryLzHistoryLoading}
              historyError={queryLzHistoryError}
              outputPreview={queryLzOutputPreview}
              outputLoading={queryLzOutputLoading}
              outputError={queryLzOutputError}
              outputExecutionId={queryLzOutputExecutionId}
              onRefreshOutput={(request) =>
                void loadQueryLzOutputPreview(queryLzRunTargetNodeKey, queryLzRunExecutionId, request)
              }
              fullscreen
              onToggleFullscreen={() => setQueryLzFullscreen(false)}
              onActiveStatementChange={setQueryLzActiveStatement}
            />
          </div>
        </div>
      </div>
    )}
  </>
  );
}
