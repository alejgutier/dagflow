import { resolveWorkflowParameterTokensInText } from "./parameters";

export const SEND_EMAIL_ATTACHMENT_LIMIT_BYTES = 20 * 1024 * 1024;
export const SEND_EMAIL_ATTACHMENT_WARN_BYTES = 18 * 1024 * 1024;

const UNSAFE_EMAIL_ATTACHMENT_EXTENSIONS = new Set([
  ".app", ".bat", ".bash", ".bin", ".cmd", ".com", ".cpl", ".dll",
  ".dmg", ".docm", ".dotm", ".exe", ".fish", ".gadget", ".hta", ".img",
  ".inf", ".ins", ".iso", ".jar", ".js", ".jse", ".lnk", ".macho",
  ".msi", ".msp", ".pif", ".pkg", ".potm", ".ppam", ".ppsm", ".pptm",
  ".ps1", ".ps1xml", ".ps2", ".ps2xml", ".psc1", ".psc2", ".psd1",
  ".psm1", ".py", ".pyc", ".pyo", ".pyw", ".reg", ".scr", ".sh",
  ".sldm", ".sys", ".url", ".vb", ".vbe", ".vbs", ".ws", ".wsc",
  ".wsf", ".wsh", ".xlam", ".xlsb", ".xlsm", ".xll", ".xltm", ".zsh",
]);

export function unsafeEmailAttachmentExtension(path: unknown): string | null {
  const fileName = String(path ?? "").trim().split(/[\\/]/).pop()?.toLowerCase() ?? "";
  const suffixes = fileName.match(/\.[^.\s]+/g) ?? [];
  return suffixes.find((extension) => UNSAFE_EMAIL_ATTACHMENT_EXTENSIONS.has(extension)) ?? null;
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function emailBodyTableNodeKeys(value: unknown): string[] {
  const keys = Array.isArray(value) ? value.map(String) : String(value ?? "").split(/[\n,;]+/);
  return [...new Set(keys.map((key) => key.trim()).filter(Boolean))];
}

export function emailBodyPreviewDocument(
  body: string,
  html: boolean,
  parameters: Record<string, unknown>,
  tables: readonly { label: string; value: string }[] = [],
): string {
  const resolved = resolveWorkflowParameterTokensInText(body, parameters);
  if (!html) {
    const content = [resolved, ...tables.map(({ label, value }) => `${label}\n${value}`)].filter(Boolean).join("\n\n");
    return `<!doctype html><html><head><meta charset="utf-8"><style>body{font-family:Inter,Arial,sans-serif;line-height:1.55;color:#0f172a;padding:24px;}pre{white-space:pre-wrap;font:14px/1.55 ui-monospace,SFMono-Regular,Menlo,monospace;}</style></head><body><pre>${escapeHtml(content)}</pre></body></html>`;
  }
  const reports = tables.map(({ label, value }) => value.includes('data-dagflow-report="v2"')
    ? value
    : `<section><h3>${escapeHtml(label)}</h3>${value}</section>`).join("\n");
  const closingTag = /<\/body\s*>/i.exec(resolved) ?? /<\/html\s*>/i.exec(resolved);
  const content = !reports ? resolved : closingTag
    ? `${resolved.slice(0, closingTag.index)}\n${reports}\n${resolved.slice(closingTag.index)}`
    : [resolved, reports].filter(Boolean).join("\n");
  if (/<html[\s>]|<!doctype/i.test(content)) return content;
  return `<!doctype html><html><head><meta charset="utf-8"><style>body{font-family:Inter,Arial,sans-serif;line-height:1.55;color:#0f172a;padding:24px;}table{border-collapse:collapse;}td,th{padding:6px 8px;}</style></head><body>${content}</body></html>`;
}
