import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { WorkflowsApi } from "../../lib/api";
import { useLanguage } from "../../lib/i18n";
import type { Workflow, WorkflowDetail } from "../../lib/types";

function workflowTimestamp(workflow: Workflow) {
  return new Date(workflow.updated_at || workflow.created_at).getTime() || 0;
}

function sortWorkflows(workflows: Workflow[]) {
  return [...workflows].sort((a, b) => {
    if (a.is_pinned !== b.is_pinned) return Number(b.is_pinned) - Number(a.is_pinned);
    const byDate = workflowTimestamp(b) - workflowTimestamp(a);
    return byDate !== 0 ? byDate : b.id - a.id;
  });
}

function upsertWorkflow(workflows: Workflow[] | undefined, workflow: Workflow) {
  const current = workflows ?? [];
  const exists = current.some((item) => item.id === workflow.id);
  const next = exists
    ? current.map((item) => (item.id === workflow.id ? { ...item, ...workflow } : item))
    : [workflow, ...current];
  return sortWorkflows(next);
}

function emptyWorkflowDetail(workflow: Workflow): WorkflowDetail {
  return { ...workflow, nodes: [], edges: [], canvas_notes: [] };
}

export function WorkflowForm({
  initial,
  onClose,
}: {
  initial: Workflow | null;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const { t } = useLanguage();
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [isActive, setIsActive] = useState(initial?.is_active ?? true);
  const [error, setError] = useState<string | null>(null);

  const submit = useMutation({
    mutationFn: () => {
      const body = {
        name,
        description: description || null,
        is_active: isActive,
      };
      return initial ? WorkflowsApi.update(initial.id, body) : WorkflowsApi.create(body);
    },
    onSuccess: (workflow) => {
      qc.setQueryData<Workflow[]>(["workflows"], (current) => upsertWorkflow(current, workflow));
      qc.setQueryData<WorkflowDetail>(["workflow", workflow.id], (current) =>
        current ? { ...current, ...workflow } : emptyWorkflowDetail(workflow),
      );
      void qc.invalidateQueries({ queryKey: ["workflows"] });
      void qc.invalidateQueries({ queryKey: ["dashboard-bootstrap"] });
      onClose();
    },
    onError: (err: any) => {
      setError(err?.response?.data?.detail ?? err.message);
    },
  });

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        submit.mutate();
      }}
      className="space-y-4"
    >
      <div>
        <label className="label">{t("workflowForm.name")}</label>
        <input
          className="input mt-1"
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
        />
      </div>
      <div>
        <label className="label">{t("workflowForm.description")}</label>
        <textarea
          className="input mt-1"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          rows={3}
        />
      </div>
      <label className="flex items-center gap-2 text-sm text-ink-primary">
        <input
          type="checkbox"
          checked={isActive}
          onChange={(e) => setIsActive(e.target.checked)}
        />
        {t("workflowForm.activeHelp")}
      </label>

      {error && (
        <div className="rounded border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">
          {error}
        </div>
      )}

      <div className="flex justify-end gap-2">
        <button type="button" className="btn-secondary" onClick={onClose}>
          {t("app.cancel")}
        </button>
        <button type="submit" className="btn-primary" disabled={submit.isPending}>
          {initial ? t("app.save") : t("app.create")}
        </button>
      </div>
    </form>
  );
}
