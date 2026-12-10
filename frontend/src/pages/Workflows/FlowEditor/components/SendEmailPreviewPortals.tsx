import { createPortal } from "react-dom";
import { Eye, Mail, X } from "lucide-react";

import { resolveWorkflowParameterTokensInText } from "../nodeConfig/parameters";
import { emailBodyPreviewDocument } from "../nodeConfig/email";
import { parseEmailRecipients } from "../../../../lib/corporateEmail";
import { emailRecipientFields } from "../nodeConfig/emailMessages";

type Translate = (es: string, en: string) => string;

interface SendEmailPreviewPortalsProps {
  attachmentHtmlPreview: { path: string; label: string; html: string } | null;
  bodyPreviewOpen: boolean;
  bodyTablePreview: { count: number; loading: boolean; tables: { label: string; value: string }[] };
  config: Record<string, unknown>;
  onCloseAttachmentPreview: () => void;
  onCloseBodyPreview: () => void;
  tr: Translate;
  workflowParameters: Record<string, unknown>;
}

export function SendEmailPreviewPortals({
  attachmentHtmlPreview,
  bodyPreviewOpen,
  bodyTablePreview,
  config,
  onCloseAttachmentPreview,
  onCloseBodyPreview,
  tr,
  workflowParameters,
}: SendEmailPreviewPortalsProps) {
  return (
    <>
      {bodyPreviewOpen &&
        createPortal(
          <div
            className="fixed inset-0 z-[130] flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm"
            role="dialog"
            aria-modal="true"
            aria-label={tr("Previsualizar correo", "Preview email")}
            onClick={onCloseBodyPreview}
          >
            <div
              className="flex h-[min(820px,calc(100vh-2rem))] w-[min(980px,calc(100vw-2rem))] flex-col overflow-hidden rounded-xl border border-line bg-bg-panel shadow-2xl"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-sky-400/25 bg-sky-500/10 text-sky-600 dark:text-sky-300">
                    <Mail className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-ink-muted">
                      {tr("Previsualizar correo", "Preview email")}
                    </div>
                    <div className="mt-0.5 truncate text-sm font-semibold text-ink-primary">
                      {resolveWorkflowParameterTokensInText(String(config.subject ?? ""), workflowParameters) ||
                        tr("Sin asunto", "No subject")}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  className="rounded-lg border border-line bg-bg-input p-2 text-ink-muted transition hover:bg-bg-hover hover:text-ink-primary"
                  onClick={onCloseBodyPreview}
                  aria-label={tr("Cerrar previsualización", "Close preview")}
                  title={tr("Cerrar previsualización", "Close preview")}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <dl className="max-h-28 shrink-0 overflow-auto border-b border-line px-4 py-2 text-xs text-ink-secondary" aria-label={tr("Destinatarios del correo", "Email recipients")}>
                {Object.entries(emailRecipientFields(config)).map(([field, value]) => {
                  const raw = resolveWorkflowParameterTokensInText(Array.isArray(value) ? value.join(", ") : String(value ?? ""), workflowParameters);
                  if (!raw.trim()) return null;
                  const parsed = parseEmailRecipients(raw);
                  const label = field === "to" ? tr("Para", "To") : field === "cc" ? "CC" : "BCC";
                  return <div key={field} className="flex gap-2 py-0.5">
                    <dt className="w-8 shrink-0 font-semibold">{label}</dt>
                    <dd className="min-w-0 break-words">{parsed.errors.length ? raw : parsed.emails.join(", ")}</dd>
                  </div>;
                })}
              </dl>
              {bodyTablePreview.count > 0 && (
                <p className="border-b border-line px-4 py-2 text-xs text-ink-secondary" role="status">
                  {bodyTablePreview.loading
                    ? tr("Cargando las tablas del mensaje…", "Loading message tables…")
                    : bodyTablePreview.tables.length < bodyTablePreview.count
                      ? tr("Hay tablas seleccionadas sin resultados disponibles para previsualizar.", "Some selected tables have no results available to preview.")
                      : tr("Vista previa con los últimos resultados disponibles. El envío usa los resultados de su ejecución.", "Preview uses the latest available results. Each sent message uses results from its own run.")}
                </p>
              )}
              <iframe
                title={tr("Previsualizar correo", "Preview email")}
                srcDoc={emailBodyPreviewDocument(
                  String(config.body ?? ""),
                  config.html !== false,
                  workflowParameters,
                  bodyTablePreview.tables,
                )}
                sandbox="allow-forms allow-popups allow-modals"
                referrerPolicy="no-referrer"
                className="min-h-0 flex-1 border-0 bg-white"
              />
            </div>
          </div>,
          document.body,
        )}
      {attachmentHtmlPreview &&
        createPortal(
          <div
            className="fixed inset-0 z-[130] flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm"
            role="dialog"
            aria-modal="true"
            aria-label={tr("Previsualizar HTML", "Preview HTML")}
            onClick={onCloseAttachmentPreview}
          >
            <div
              className="flex h-[min(860px,calc(100vh-2rem))] w-[min(1180px,calc(100vw-2rem))] flex-col overflow-hidden rounded-xl border border-line bg-bg-panel shadow-2xl"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-sky-400/25 bg-sky-500/10 text-sky-600 dark:text-sky-300">
                    <Eye className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-ink-muted">
                      {tr("Previsualizar HTML", "Preview HTML")}
                    </div>
                    <div className="mt-0.5 truncate text-sm font-semibold text-ink-primary">
                      {attachmentHtmlPreview.label || tr("Reporte HTML", "HTML report")}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  className="rounded-lg border border-line bg-bg-input p-2 text-ink-muted transition hover:bg-bg-hover hover:text-ink-primary"
                  onClick={onCloseAttachmentPreview}
                  aria-label={tr("Cerrar previsualización", "Close preview")}
                  title={tr("Cerrar previsualización", "Close preview")}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <iframe
                title={attachmentHtmlPreview.label || tr("Reporte HTML", "HTML report")}
                srcDoc={attachmentHtmlPreview.html}
                sandbox="allow-scripts allow-forms allow-popups allow-modals"
                referrerPolicy="no-referrer"
                className="min-h-0 flex-1 border-0 bg-white"
              />
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
