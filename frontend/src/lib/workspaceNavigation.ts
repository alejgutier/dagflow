import type { IntegrationConnection } from "./types";

export const OPEN_COMMAND_PALETTE = "dagflow:open-command-palette";

export function openCommandPalette() {
  window.dispatchEvent(new Event(OPEN_COMMAND_PALETTE));
}

const workspacePaths = {
  workflow: "workflows",
  project: "projects",
  schedule: "schedules",
  connection: "connections",
  execution: "executions",
} as const;

export type WorkspaceKind = keyof typeof workspacePaths;
export type WorkspaceItem = { kind: WorkspaceKind; id: number };
export type ListDetailKind = "project" | "schedule" | "connection" | "variable" | "secret";

export function positiveId(value: string | null) {
  if (!value || !/^\d+$/.test(value)) return undefined;
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : undefined;
}

export function workspaceItemKey({ kind, id }: WorkspaceItem) {
  return `${kind}-${id}`;
}

export function workspaceItemHref({ kind, id }: WorkspaceItem) {
  const path = `/${workspacePaths[kind]}`;
  return kind === "workflow" || kind === "execution" ? `${path}/${id}` : `${path}?${kind}=${id}`;
}

export function isWorkspaceItem(value: unknown): value is WorkspaceItem {
  if (!value || typeof value !== "object" || !("kind" in value) || !("id" in value)) return false;
  return typeof value.kind === "string" && Object.hasOwn(workspacePaths, value.kind) &&
    typeof value.id === "number" && Number.isSafeInteger(value.id) && value.id > 0;
}

export function isListedConnection(connection: IntegrationConnection) {
  return connection.provider === "impala_odbc" || connection.provider === "microsoft_outlook";
}

export function normalizeWorkspaceSearch(query: string) {
  return query.normalize("NFD").replace(/\p{M}/gu, "").trim().toLowerCase();
}
