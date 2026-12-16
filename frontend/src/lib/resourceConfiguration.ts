import type { ResourceUsage } from "./types";

export type ConfigurationTarget = { nodeKey: string; superNodeKey?: string; field?: string; requestKey: string };

export function workflowConfigurationHref(usage: ResourceUsage) {
  if (usage.scope === "schedule" && usage.schedule_id) return `/schedules?schedule=${usage.schedule_id}`;
  if (usage.scope === "connection" && usage.via_connection_id) return `/connections?connection=${usage.via_connection_id}`;
  if (!usage.workflow_id) return null;
  const params = new URLSearchParams();
  if (usage.node_key) params.set("configure", usage.node_key);
  if (usage.super_node_key) params.set("supernode", usage.super_node_key);
  if (usage.node_key && usage.field) params.set("field", usage.field);
  const query = params.toString();
  return `/workflows/${usage.workflow_id}${query ? `?${query}` : ""}`;
}

export function focusConfigurationField(container: ParentNode, field: string) {
  const leaf = field.replace(/\[\d+\]$/, "").split(".").at(-1);
  const fields = Array.from(container.querySelectorAll<HTMLElement>("[data-config-field]"));
  const match = fields.find((element) => element.dataset.configField === field) ??
    fields.find((element) => element.dataset.configField === leaf);
  if (!match || match.getClientRects().length === 0) return false;
  const control = match.matches("input, select, textarea, [contenteditable=true], button, [tabindex]")
    ? match : match.querySelector<HTMLElement>("input, select, textarea, [contenteditable=true], button, [tabindex]");
  match.scrollIntoView({ block: "nearest" });
  control?.focus({ preventScroll: true });
  return true;
}
