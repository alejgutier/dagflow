export const MANUAL_URL = "/manual-usuario.html";

export const MANUAL_DESTINATIONS = {
  "node-python_project": "/projects",
  "global-variable-checks": "/variables",
  "vault-credentials": "/secrets",
  "connection-checks": "/connections",
  "odbc-connection": "/connections",
  "graph-connection": "/connections",
  "resources-cache": "/resources",
  "configuration": "/settings?section=etl",
  "troubleshooting": "/settings",
} as const;

export type ManualTopic = keyof typeof MANUAL_DESTINATIONS;

export function manualHref(topic: ManualTopic) {
  return `/help?section=${encodeURIComponent(topic)}`;
}

export function manualTopic(value: string | null): ManualTopic | null {
  return value && Object.prototype.hasOwnProperty.call(MANUAL_DESTINATIONS, value) ? value as ManualTopic : null;
}
