import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  Clock3,
  Loader2,
  MessageSquareText,
  RefreshCw,
  ThumbsDown,
  ThumbsUp,
  UserCheck,
} from "lucide-react";

import { useToast } from "../../../../components/Toast";
import { ExecutionsApi } from "../../../../lib/api";
import { friendlyErrorMessage } from "../../../../lib/errors";
import type { ApprovalRequest, ExecutionDetail } from "../../../../lib/types";

type Translate = (es: string, en: string) => string;

export function HumanApprovalConfig({
  config,
  setCfg,
  tr,
  executionId,
  nodeKey,
}: {
  config: Record<string, unknown>;
  setCfg: (key: string, value: unknown) => void;
  tr: Translate;
  executionId?: number | null;
  nodeKey?: string | null;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [decisionComment, setDecisionComment] = useState("");
  const timeoutMinutes = Math.max(0, Math.trunc(Number(config.timeout_minutes ?? 0) || 0));
  const allowedRoles = Array.isArray(config.allowed_roles)
    ? config.allowed_roles.map(String).join(", ")
    : String(config.allowed_roles ?? "");
  const runtimeQueryKey = useMemo(
    () => ["human-approval-runtime", executionId, nodeKey] as const,
    [executionId, nodeKey],
  );
  const runtime = useQuery({
    queryKey: runtimeQueryKey,
    queryFn: () => ExecutionsApi.get(Number(executionId)),
    enabled: Boolean(executionId && nodeKey),
    staleTime: 0,
    refetchInterval: (query) => {
      const detail = query.state.data as ExecutionDetail | undefined;
      if (!detail || !nodeKey) return 1_000;
      const request = detail.approval_requests?.find(
        (item) => item.node_key === nodeKey && item.status === "pending",
      );
      const nodeExecution = detail.node_executions.find((item) => item.node_key === nodeKey);
      return request || nodeExecution?.status === "paused" ? 1_000 : false;
    },
    refetchIntervalInBackground: false,
    retry: 1,
  });
  const pendingApproval = runtime.data?.approval_requests?.find(
    (item) => item.node_key === nodeKey && item.status === "pending",
  ) ?? null;
  const latestApproval = runtime.data?.approval_requests
    ?.filter((item) => item.node_key === nodeKey)
    .sort((left, right) => right.id - left.id)[0] ?? null;
  const runtimeNode = runtime.data?.node_executions.find((item) => item.node_key === nodeKey) ?? null;
  const waitingForRequest = runtimeNode?.status === "paused" && !pendingApproval;

  useEffect(() => {
    setDecisionComment("");
  }, [pendingApproval?.id]);

  const decide = useMutation({
    mutationFn: ({
      request,
      decision,
    }: {
      request: ApprovalRequest;
      decision: "approve" | "reject";
    }) => ExecutionsApi.decideApproval(
      request.execution_id,
      request.id,
      decision,
      decisionComment,
    ),
    onSuccess: (approval) => {
      qc.setQueryData<ExecutionDetail>(runtimeQueryKey, (current) => current
        ? {
            ...current,
            approval_requests: (current.approval_requests ?? []).map((item) =>
              item.id === approval.id ? approval : item,
            ),
          }
        : current);
      void qc.invalidateQueries({ queryKey: ["flow-execution-detail", approval.execution_id] });
      void qc.invalidateQueries({ queryKey: ["execution", approval.execution_id] });
      void qc.invalidateQueries({ queryKey: ["workflow-executions"] });
      void runtime.refetch();
      toast.success(
        approval.status === "approved"
          ? tr("Aprobación registrada", "Approval recorded")
          : tr("Rechazo registrado", "Rejection recorded"),
        tr("La ejecución continuará automáticamente.", "The execution will continue automatically."),
      );
    },
    onError: (error) => {
      toast.error(
        tr("No se pudo registrar la decisión", "Could not save the decision"),
        friendlyErrorMessage(
          error,
          tr("Actualiza el estado e intenta nuevamente.", "Refresh the state and try again."),
        ),
      );
      void runtime.refetch();
    },
  });
  const commentMissing = Boolean(pendingApproval?.required_comment && !decisionComment.trim());

  return (
    <div className="space-y-4">
      {pendingApproval ? (
        <div className="rounded-xl border border-amber-400/50 bg-amber-500/10 p-4 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="text-xs font-bold uppercase tracking-wide text-amber-700 dark:text-amber-200">
                {tr("Decisión pendiente", "Decision pending")}
              </div>
              <div className="mt-1 text-sm font-semibold text-ink-primary">{pendingApproval.title}</div>
              <div className="mt-1 text-xs text-ink-secondary">
                {tr(`Ejecución #${pendingApproval.execution_id}`, `Execution #${pendingApproval.execution_id}`)}
              </div>
            </div>
            <span className="rounded-full border border-amber-400/40 bg-amber-500/15 px-2.5 py-1 text-xs font-semibold text-amber-800 dark:text-amber-100">
              {tr("Esperando respuesta", "Awaiting response")}
            </span>
          </div>
          {pendingApproval.message && (
            <p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-ink-secondary">
              {pendingApproval.message}
            </p>
          )}
          <label className="label mt-4">
            {pendingApproval.required_comment
              ? tr("Comentario obligatorio", "Required comment")
              : tr("Comentario (opcional)", "Comment (optional)")}
          </label>
          <textarea
            className="input mt-1 min-h-[82px]"
            value={decisionComment}
            maxLength={4000}
            onChange={(event) => setDecisionComment(event.target.value)}
            placeholder={tr("Motivo de la decisión", "Reason for the decision")}
          />
          <div className="mt-3 flex flex-wrap justify-end gap-2">
            <button
              type="button"
              className="btn-danger"
              disabled={decide.isPending || commentMissing}
              onClick={() => decide.mutate({ request: pendingApproval, decision: "reject" })}
            >
              {decide.isPending && decide.variables?.decision === "reject"
                ? <Loader2 className="h-4 w-4 animate-spin" />
                : <ThumbsDown className="h-4 w-4" />}
              {tr("Rechazar", "Reject")}
            </button>
            <button
              type="button"
              className="btn-run"
              disabled={decide.isPending || commentMissing}
              onClick={() => decide.mutate({ request: pendingApproval, decision: "approve" })}
            >
              {decide.isPending && decide.variables?.decision === "approve"
                ? <Loader2 className="h-4 w-4 animate-spin" />
                : <ThumbsUp className="h-4 w-4" />}
              {tr("Aprobar", "Approve")}
            </button>
          </div>
          <div className="mt-3 text-xs text-ink-secondary">
            {tr(
              "Esta acción resuelve la ejecución actual; no modifica la configuración del nodo.",
              "This action resolves the current execution; it does not change the node configuration.",
            )}
          </div>
        </div>
      ) : waitingForRequest || runtime.isFetching ? (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-400/35 bg-amber-500/10 p-4">
          <div className="flex items-center gap-3">
            <Loader2 className="h-5 w-5 animate-spin text-amber-500" />
            <div>
              <div className="text-sm font-semibold text-ink-primary">
                {tr("Buscando la solicitud pendiente", "Finding the pending request")}
              </div>
              <div className="mt-0.5 text-xs text-ink-secondary">
                {tr("La ejecución está pausada; la acción aparecerá aquí.", "The execution is paused; the action will appear here.")}
              </div>
            </div>
          </div>
          <button type="button" className="btn-secondary" onClick={() => void runtime.refetch()}>
            <RefreshCw className="h-4 w-4" />
            {tr("Actualizar", "Refresh")}
          </button>
        </div>
      ) : latestApproval && latestApproval.status !== "pending" ? (
        <div className="flex items-start gap-3 rounded-xl border border-emerald-400/35 bg-emerald-500/10 p-4">
          <CheckCircle2 className="mt-0.5 h-5 w-5 text-emerald-500" />
          <div>
            <div className="text-sm font-semibold text-ink-primary">
              {latestApproval.status === "approved"
                ? tr("La ejecución fue aprobada", "The execution was approved")
                : tr("La ejecución fue rechazada", "The execution was rejected")}
            </div>
            <div className="mt-0.5 text-xs text-ink-secondary">
              {latestApproval.decided_by_name || tr("Decisión registrada", "Decision recorded")}
            </div>
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-brand-400/30 bg-brand-500/10 p-4 text-xs leading-5 text-ink-secondary">
          {tr(
            "Cuando una ejecución llegue a este nodo, abre nuevamente el nodo: aquí aparecerán los botones Aprobar y Rechazar.",
            "When an execution reaches this node, open it again: the Approve and Reject buttons will appear here.",
          )}
        </div>
      )}

      <div className="rounded-xl border border-line bg-bg-panel p-4">
        <div className="flex items-start gap-3">
          <div className="rounded-lg border border-rose-300/40 bg-rose-500/10 p-2 text-rose-600 dark:text-rose-200">
            <UserCheck className="h-5 w-5" />
          </div>
          <div>
            <div className="text-sm font-semibold text-ink-primary">
              {tr("Decisión humana", "Human decision")}
            </div>
            <p className="mt-1 text-xs leading-5 text-ink-secondary">
              {tr(
                "Pausa únicamente esta ruta, libera los workers y continúa por Aprobado o Rechazado cuando una persona decida.",
                "Pauses only this route, releases workers, and continues through Approved or Rejected after a person decides.",
              )}
            </p>
          </div>
        </div>
      </div>

      <div>
        <label className="label">{tr("Título de la solicitud", "Request title")}</label>
        <input
          className="input mt-1"
          value={String(config.title ?? "")}
          maxLength={255}
          onChange={(event) => setCfg("title", event.target.value)}
          placeholder={tr("Aprobar publicación a producción", "Approve production release")}
        />
      </div>

      <div>
        <label className="label">{tr("Contexto para el aprobador", "Context for the approver")}</label>
        <textarea
          className="input mt-1 min-h-[110px]"
          value={String(config.message ?? "")}
          onChange={(event) => setCfg("message", event.target.value)}
          placeholder={tr(
            "Explica qué debe revisar la persona antes de decidir.",
            "Explain what the person should review before deciding.",
          )}
        />
        <div className="helper">
          {tr(
            "Puedes usar parámetros y XCom igual que en otros nodos.",
            "You can use parameters and XCom just like in other nodes.",
          )}
        </div>
      </div>

      <label className="flex items-start gap-3 rounded-xl border border-line bg-bg-hover/20 p-3">
        <input
          type="checkbox"
          className="mt-0.5 h-4 w-4 rounded border-line"
          checked={config.required_comment === true}
          onChange={(event) => setCfg("required_comment", event.target.checked)}
        />
        <span>
          <span className="flex items-center gap-2 text-sm font-semibold text-ink-primary">
            <MessageSquareText className="h-4 w-4 text-brand-400" />
            {tr("Exigir comentario", "Require comment")}
          </span>
          <span className="mt-1 block text-xs text-ink-secondary">
            {tr(
              "La aprobación o el rechazo no se podrán enviar sin una justificación.",
              "Approval or rejection cannot be submitted without a justification.",
            )}
          </span>
        </span>
      </label>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div>
          <label className="label">{tr("Vencimiento (minutos)", "Timeout (minutes)")}</label>
          <div className="relative mt-1">
            <Clock3 className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
            <input
              type="number"
              min={0}
              max={525600}
              className="input pl-9"
              value={timeoutMinutes}
              onChange={(event) => setCfg("timeout_minutes", Math.max(0, Number(event.target.value) || 0))}
            />
          </div>
          <div className="helper">{tr("0 significa sin vencimiento.", "0 means no timeout.")}</div>
        </div>
        <div>
          <label className="label">{tr("Al vencer", "On timeout")}</label>
          <select
            className="input mt-1"
            value={String(config.timeout_action ?? "reject") === "approve" ? "approve" : "reject"}
            onChange={(event) => setCfg("timeout_action", event.target.value)}
            disabled={timeoutMinutes === 0}
          >
            <option value="reject">{tr("Continuar por Rechazado", "Continue through Rejected")}</option>
            <option value="approve">{tr("Continuar por Aprobado", "Continue through Approved")}</option>
          </select>
        </div>
      </div>

      <div>
        <label className="label">{tr("Roles autorizados (opcional)", "Allowed roles (optional)")}</label>
        <input
          className="input mt-1"
          value={allowedRoles}
          onChange={(event) => setCfg("allowed_roles", event.target.value)}
          placeholder={tr("Ej.: admin, operator", "E.g. admin, operator")}
        />
        <div className="helper">
          {tr(
            "Vacío permite decidir a cualquier persona con permiso de edición. Los superadministradores siempre pueden decidir.",
            "Empty allows any editor to decide. Super administrators can always decide.",
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-lg border border-emerald-300/60 bg-emerald-500/10 p-3">
          <div className="text-xs font-bold uppercase text-emerald-700 dark:text-emerald-200">A · {tr("Aprobado", "Approved")}</div>
          <div className="mt-1 text-xs text-ink-secondary">on_success</div>
        </div>
        <div className="rounded-lg border border-rose-300/60 bg-rose-500/10 p-3">
          <div className="text-xs font-bold uppercase text-rose-700 dark:text-rose-200">R · {tr("Rechazado", "Rejected")}</div>
          <div className="mt-1 text-xs text-ink-secondary">on_failure</div>
        </div>
      </div>
    </div>
  );
}
