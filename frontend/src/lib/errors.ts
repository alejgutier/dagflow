function stringifyDetail(detail: unknown): string | null {
  if (!detail) return null;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    return detail
      .map((item) => {
        if (typeof item === "string") return item;
        if (item && typeof item === "object") {
          const record = item as Record<string, unknown>;
          const message = record.message ?? record.msg;
          const loc = Array.isArray(record.loc) ? record.loc.filter(Boolean).join(".") : null;
          if (message && loc) return `${loc}: ${message}`;
          if (message) return String(message);
          return JSON.stringify(record);
        }
        return String(item);
      })
      .join(". ");
  }
  if (typeof detail === "object") {
    const record = detail as Record<string, unknown>;
    const graphErrors = record.graph_errors;
    const items = record.items;
    if (Array.isArray(graphErrors) && graphErrors.length > 0) {
      return stringifyDetail(graphErrors);
    }
    if (Array.isArray(items) && items.length > 0) {
      return stringifyDetail(items);
    }
    if (typeof record.message === "string") return record.message;
    if (typeof record.msg === "string") return record.msg;
    if (typeof record.detail === "string") return record.detail;
  }
  return null;
}

export function friendlyErrorMessage(error: unknown, fallback: string): string {
  const anyError = error as any;
  const raw =
    stringifyDetail(anyError?.response?.data?.detail) ??
    stringifyDetail(anyError?.response?.data) ??
    anyError?.message ??
    fallback;
  const message = String(raw);

  if (message.includes("Preflight bloqueó la ejecución")) {
    return message.replace(
      "Preflight bloqueó la ejecución:",
      "Dagflow bloqueó la ejecución porque encontró un problema antes de iniciar:",
    );
  }
  if (message.includes("body.nodes") && message.includes(".type") && message.includes("Input should be")) {
    return "El servidor no reconoce uno de los tipos de nodo del canvas. Refresca Dagflow y reinicia el backend para cargar la versión más reciente antes de seguir editando.";
  }
  if (message.includes("Workflow not found")) return "No se encontró el flujo solicitado.";
  if (message.includes("Project not found")) return "No se encontró el proyecto solicitado.";
  if (message.includes("Connection not found")) return "No se encontró la conexión solicitada.";
  if (message.includes("Not enough permissions")) {
    return "No tienes permisos suficientes para esta acción.";
  }
  if (message.includes("Network Error")) {
    return "No se pudo conectar con Dagflow. Revisa tu conexión e intenta de nuevo.";
  }
  return message || fallback;
}

export async function normalizeDownloadError(error: unknown): Promise<unknown> {
  const response = (error as { response?: { data?: unknown } } | null)?.response;
  // Axios also wraps JSON error responses as blobs when downloading a ZIP.
  // Decode only small error bodies, preserving the original error and status.
  if (!response || typeof Blob === "undefined" || !(response.data instanceof Blob) || response.data.size > 1024 * 1024) return error;
  try {
    response.data = JSON.parse(await response.data.text());
  } catch {
    // HTML, interrupted downloads and other non-JSON failures keep their fallback.
  }
  return error;
}
