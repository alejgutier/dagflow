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

export function emailBodyPreviewDocument(body: string, html: boolean, parameters: Record<string, unknown>): string {
  const resolved = resolveWorkflowParameterTokensInText(body, parameters);
  if (!html) {
    return `<!doctype html><html><head><meta charset="utf-8"><style>body{font-family:Inter,Arial,sans-serif;line-height:1.55;color:#0f172a;padding:24px;}pre{white-space:pre-wrap;font:14px/1.55 ui-monospace,SFMono-Regular,Menlo,monospace;}</style></head><body><pre>${escapeHtml(resolved)}</pre></body></html>`;
  }
  if (/<html[\s>]|<!doctype/i.test(resolved)) return resolved;
  return `<!doctype html><html><head><meta charset="utf-8"><style>body{font-family:Inter,Arial,sans-serif;line-height:1.55;color:#0f172a;padding:24px;}table{border-collapse:collapse;}td,th{padding:6px 8px;}</style></head><body>${resolved}</body></html>`;
}
