// Serialize graph writes within a workflow, including autosave and save-before-
// run. A late older request must not overwrite the user's newer configuration.
// Different workflows remain independent; this does not queue executions.
const pendingSaves = new Map<number, Promise<unknown>>();

export function queueWorkflowGraphSave<T>(workflowId: number, save: () => Promise<T>): Promise<T> {
  const previous = pendingSaves.get(workflowId);
  const next = (previous ? previous.catch(() => undefined) : Promise.resolve()).then(save);
  pendingSaves.set(workflowId, next);
  const cleanup = () => {
    if (pendingSaves.get(workflowId) === next) pendingSaves.delete(workflowId);
  };
  // Both branches handle cleanup without an unobserved rejected finally promise.
  void next.then(cleanup, cleanup);
  return next;
}
