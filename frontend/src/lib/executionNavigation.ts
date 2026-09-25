export type WorkflowReturnTab = "canvas" | "runs";

export interface ExecutionNavigationState {
  returnToWorkflow: {
    id: number;
    tab: WorkflowReturnTab;
  };
}

export function executionReturnState(id: number, tab: WorkflowReturnTab): ExecutionNavigationState {
  return { returnToWorkflow: { id, tab } };
}

export function readWorkflowReturnState(state: unknown, workflowId: number): ExecutionNavigationState | null {
  if (!state || typeof state !== "object" || !("returnToWorkflow" in state)) return null;
  const value = state.returnToWorkflow;
  if (!value || typeof value !== "object" || !("id" in value) || !("tab" in value)) return null;
  if (value.id !== workflowId || (value.tab !== "canvas" && value.tab !== "runs")) return null;
  return executionReturnState(workflowId, value.tab);
}
