export function newestWorkflowRevision<T extends { graph_revision?: number }>(current: T | undefined, received: T): T {
  return current && (current.graph_revision ?? 0) > (received.graph_revision ?? 0) ? current : received;
}

export function isWorkflowEditConflict(error: unknown): boolean {
  const failure = error as { code?: string; response?: { status?: number; data?: { detail?: { code?: string } } } };
  return failure?.code === "workflow_graph_conflict" ||
    (failure?.response?.status === 409 && failure.response.data?.detail?.code === "workflow_graph_conflict");
}

export class WorkflowRevisionGuard {
  revision: number;
  conflicted = false;

  constructor(revision = 0) { this.revision = revision; }

  beforeSave() {
    if (!this.conflicted) return;
    throw Object.assign(new Error("El flujo cambió en otra pestaña. Resuelve el conflicto antes de guardar."), {
      code: "workflow_graph_conflict",
    });
  }

  getRevision() { return this.revision; }

  onSaved(workflow: { graph_revision?: number }) { this.adopt(workflow.graph_revision ?? this.revision); }

  onConflict() { this.conflicted = true; }

  adopt(revision: number) {
    if (!this.conflicted) this.revision = Math.max(this.revision, revision);
  }

  reset(revision: number) {
    this.revision = revision;
    this.conflicted = false;
  }
}
