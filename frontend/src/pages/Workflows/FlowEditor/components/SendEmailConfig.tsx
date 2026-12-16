import { NodeConnectionCheck, NodeVariableCheck } from "./NodeDependencyCheck";
import { T } from "../../../../lib/i18n";
import { CheckCircle2, Eye, File, FileCode2, FolderOpen, Loader2, Mail, ShieldAlert, Table2, X } from "lucide-react";

import {
  ATTACHMENT_SAFE_EMAIL_DOMAIN_LABEL,
  CORPORATE_EMAIL_SUFFIX,
  parseEmailRecipients,
} from "../../../../lib/corporateEmail";
import type { IntegrationConnection } from "../../../../lib/types";
import type { EtlAttachmentOption } from "../NodeConfigModal";
import { emailBodyTableNodeKeys } from "../nodeConfig/email";
import { emailResultMessage, type EmailOutcome } from "../nodeConfig/emailMessages";

type Translate = (es: string, en: string) => string;

interface SendEmailConfigProps {
  config: Record<string, unknown>;
  messageConfig: Record<string, unknown>;
  outlookConnections: IntegrationConnection[];
  canResolveDefaultConnection: boolean;
  activeOutcome: EmailOutcome;
  onSelectOutcome: (outcome: EmailOutcome) => void;
  onMessageModeChange: (enabled: boolean) => void;
  onOutcomeEnabledChange: (outcome: EmailOutcome, enabled: boolean) => void;
  onRecipientSharingChange: (shared: boolean) => void;
  attachmentNodeKeys: string[];
  flowAttachmentOptions: EtlAttachmentOption[];
  selectedAttachmentOptions: EtlAttachmentOption[];
  effectiveAttachmentCount: number;
  attachmentTotalBytes: number;
  attachmentLimitBytes: number;
  attachmentHasUnknownSize: boolean;
  attachmentLimitExceeded: boolean;
  attachmentNearLimit: boolean;
  externalAttachmentBlocked: boolean;
  attachmentUnsafeRecipients: string[];
  attachmentPreviewError: string | null;
  localAttachmentError: string | null;
  localAttachmentPaths: string[];
  pickingLocalAttachment: boolean;
  previewingAttachmentPath: string | null;
  setCfg: (key: string, value: unknown) => void;
  onOpenBodyPreview: () => void;
  onPickLocalAttachment: () => void;
  onRemoveLocalAttachment: (path: string) => void;
  previewAttachmentHtml: {
    mutate: (payload: { path: string; label: string }) => void;
  };
  tr: Translate;
}

function formatAttachmentBytes(value?: number | null): string {
  if (value == null || !Number.isFinite(value) || value < 0) return "n/d";
  const units = ["B", "KB", "MB", "GB"];
  let size = value;
  let unitIndex = 0;
  while (size >= 1024 && unitIndex < units.length - 1) {
    size /= 1024;
    unitIndex += 1;
  }
  return `${size >= 10 || unitIndex === 0 ? size.toFixed(0) : size.toFixed(1)} ${units[unitIndex]}`;
}

function CorporateRecipientsPreview({ label, value }: { label: string; value: unknown }) {
  const raw = Array.isArray(value) ? value.join(", ") : String(value ?? "");
  const parsed = parseEmailRecipients(raw);
  if (!raw.trim()) return null;
  return (
    <div className="mt-2 space-y-2">
      {parsed.emails.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {parsed.emails.map((email) => (
            <span
              key={email}
              className="rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-200"
            >
              {email}
            </span>
          ))}
        </div>
      )}
      {parsed.duplicates.length > 0 && (
        <div className="text-xs text-amber-600 dark:text-amber-300">
          <T es={"Duplicados omitidos:"} en={"Duplicates omitted:"} /> {parsed.duplicates.join(", ")}
        </div>
      )}
      {parsed.attachmentUnsafeEmails.length > 0 && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-2 py-1.5 text-xs font-medium text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
          {label}<T es={": dominios externos permitidos sin adjuntos:"} en={": External domains allowed without attachments:"} /> {parsed.attachmentUnsafeEmails.join(", ")}
        </div>
      )}
      {parsed.errors.map((item) => (
        <div key={item} className="text-xs font-medium text-rose-500">
          {item}
        </div>
      ))}
    </div>
  );
}

export function SendEmailConfig({
  config,
  messageConfig,
  outlookConnections,
  canResolveDefaultConnection,
  activeOutcome,
  onSelectOutcome,
  onMessageModeChange,
  onOutcomeEnabledChange,
  onRecipientSharingChange,
  attachmentNodeKeys,
  flowAttachmentOptions,
  selectedAttachmentOptions,
  effectiveAttachmentCount,
  attachmentTotalBytes,
  attachmentLimitBytes,
  attachmentHasUnknownSize,
  attachmentLimitExceeded,
  attachmentNearLimit,
  externalAttachmentBlocked,
  attachmentUnsafeRecipients,
  attachmentPreviewError,
  localAttachmentError,
  localAttachmentPaths,
  pickingLocalAttachment,
  previewingAttachmentPath,
  setCfg,
  onOpenBodyPreview,
  onPickLocalAttachment,
  onRemoveLocalAttachment,
  previewAttachmentHtml,
  tr,
}: SendEmailConfigProps) {
  const savedEngine = String(messageConfig.mail_engine ?? "").trim().toLowerCase();
  const mailEngine = ["graph", "microsoft_graph"].includes(savedEngine) ? "graph" : savedEngine === "classic" ? "classic" : "auto";
  const selectedConnectionId = String(messageConfig.connection_id ?? "");
  const defaultConnection = canResolveDefaultConnection && !selectedConnectionId
    ? mailEngine === "graph" ? [...outlookConnections].sort((a, b) => b.id - a.id)[0]
      : mailEngine === "auto" && outlookConnections.length === 1 ? outlookConnections[0] : undefined
    : undefined;
  const editingFailure = messageConfig.message_mode === "by_result" && activeOutcome === "failure";
  const independentRecipients = messageConfig.message_mode === "by_result" && messageConfig.share_recipients === false;
  const setAttachmentNode = (nodeId: string, checked: boolean) => {
    const next = new Set(attachmentNodeKeys);
    if (checked) next.add(nodeId);
    else next.delete(nodeId);
    setCfg("attachment_node_keys", [...next]);
  };
  const bodyTableNodeKeys = emailBodyTableNodeKeys(config.body_table_node_keys);
  const ingestionTableOptions = flowAttachmentOptions.filter((option) => ["table_ingestion_stats", "data_quality_lz"].includes(option.type));
  const setBodyTableNode = (nodeId: string, checked: boolean) => {
    const next = new Set(bodyTableNodeKeys);
    if (checked) next.add(nodeId);
    else next.delete(nodeId);
    setCfg("body_table_node_keys", [...next]);
  };
  const totalTone = attachmentLimitExceeded
    ? "border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-200"
    : externalAttachmentBlocked
      ? "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100"
      : attachmentNearLimit
        ? "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200"
        : "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-500/10 dark:text-emerald-200";

  return (
    <div className="space-y-4">
      <section className="space-y-2 rounded-lg border border-sky-500/25 bg-sky-500/10 px-3 py-2.5" aria-label={tr("Método de envío", "Delivery method")}>
        <label className="block text-xs font-semibold text-ink-primary">
          <span className="flex items-center gap-2"><Mail className="h-4 w-4 text-sky-600 dark:text-sky-300" />{tr("Método de envío", "Delivery method")}</span>
          <select className="input mt-1" value={mailEngine} onChange={(event) => setCfg("mail_engine", event.target.value)}>
            <option value="auto">{tr("Automático (prioriza Outlook clásico)", "Automatic (prefer classic Outlook)")}</option>
            <option value="classic">{tr("Outlook clásico (local)", "Classic Outlook (local)")}</option>
            <option value="graph">{tr("Microsoft Graph (nuevo Outlook)", "Microsoft Graph (new Outlook)")}</option>
          </select>
        </label>
        {mailEngine !== "classic" && (
          <label className="block text-xs font-semibold text-ink-primary">
            {tr("Conexión Microsoft Graph", "Microsoft Graph connection")}
            <select data-config-field="connection_id" className="input mt-1" value={selectedConnectionId} onChange={(event) => setCfg("connection_id", event.target.value ? Number(event.target.value) : null)}>
              <option value="">{tr("Conexión predeterminada", "Default connection")}</option>
              {selectedConnectionId && !outlookConnections.some((connection) => String(connection.id) === selectedConnectionId) && (
                <option value={selectedConnectionId}>{tr("Conexión no disponible", "Connection unavailable")} (#{selectedConnectionId})</option>
              )}
              {outlookConnections.map((connection) => (
                <option key={connection.id} value={connection.id}>{connection.name} · {connection.default_mailbox}</option>
              ))}
            </select>
            {defaultConnection && <span className="mt-1 block text-xs text-ink-secondary">
              {mailEngine === "graph" ? tr("Conexión predeterminada de Graph", "Default Graph connection")
                : tr("Conexión si Dagflow recurre a Graph", "Connection if Dagflow falls back to Graph")}
              {" · "}{defaultConnection.name}
            </span>}
            <NodeConnectionCheck id={selectedConnectionId || defaultConnection?.id} />
          </label>
        )}
        <p className="text-xs text-ink-secondary">
          {mailEngine === "graph"
            ? tr("Envía desde el buzón autorizado, sin abrir Outlook. Crea y prueba la conexión en Conexiones. Graph admite adjuntos pequeños; el mensaje completo debe caber en 4 MB codificados.", "Sends from the authorized mailbox without opening Outlook. Create and test the connection in Connections. Graph supports small attachments; the encoded message must fit within 4 MB.")
            : mailEngine === "auto"
              ? tr("Usa Graph si Outlook clásico no está disponible antes de enviar. Selecciona la conexión si tienes más de un buzón configurado.", "Uses Graph if classic Outlook is unavailable before sending. Select the connection if you have multiple mailboxes configured.")
              : tr("Usa el perfil de Outlook clásico en el equipo Windows que ejecuta Dagflow.", "Uses the classic Outlook profile on the Windows machine running Dagflow.")}
        </p>
      </section>

      <section className="space-y-2" aria-label={tr("Cuándo enviar", "When to send")}>
        <h3 className="text-xs font-bold uppercase tracking-wide text-ink-muted">{tr("1. ¿Cuándo enviar?", "1. When to send?")}</h3>
        <div className="grid grid-cols-2 gap-2" role="group" aria-label={tr("Tipo de mensaje", "Message type")}>
          {([
            { byResult: false, title: tr("Mensaje único", "Single message"), detail: tr("Sigue las conexiones", "Follows connections") },
            { byResult: true, title: tr("Según resultado", "By result"), detail: tr("Éxito o fallo", "Success or failure") },
          ] as const).map(({ byResult, title, detail }) => {
            const selected = (messageConfig.message_mode === "by_result") === byResult;
            return (
              <button key={title} type="button" aria-pressed={selected} onClick={() => onMessageModeChange(byResult)}
                className={`rounded-lg border px-3 py-2 text-left transition-colors ${selected ? "border-brand-500/50 bg-brand-500/10 text-ink-primary" : "border-line bg-bg-panel text-ink-secondary hover:border-brand-500/30"}`}>
                <span className="block text-sm font-semibold">{title}</span>
                <span className="block text-xs opacity-80">{detail}</span>
              </button>
            );
          })}
        </div>
        {messageConfig.message_mode === "by_result" && (
          <>
            <p className="text-xs text-ink-secondary">{tr("Activa los resultados que enviarán correo y selecciona uno para editarlo. Si una entrada conectada falla, tiene prioridad.", "Enable the outcomes that send email and select one to edit. A failed connected input takes priority.")}</p>
            <div className="grid grid-cols-2 gap-2" role="group" aria-label={tr("Mensajes por resultado", "Outcome messages")}>
              {(["success", "failure"] as const).map((outcome) => {
                const enabled = emailResultMessage(messageConfig, outcome).enabled === true;
                const selected = activeOutcome === outcome;
                return (
                  <div key={outcome} className={`rounded-lg border px-2.5 py-2 ${selected ? (outcome === "success" ? "border-emerald-500/50 bg-emerald-500/10" : "border-rose-500/50 bg-rose-500/10") : "border-line bg-bg-panel"}`}>
                    <button type="button" aria-pressed={selected} onClick={() => onSelectOutcome(outcome)}
                      className="w-full text-left text-sm font-semibold text-ink-primary">
                      {outcome === "success" ? tr("Si termina bien", "On success") : tr("Si falla", "On failure")}
                      <span className="block text-xs font-normal text-ink-secondary">{selected ? tr("Editando este mensaje", "Editing this message") : tr("Seleccionar para editar", "Select to edit")}</span>
                    </button>
                    <label className="mt-2 flex items-center gap-2 border-t border-line pt-2 text-xs font-medium text-ink-secondary">
                      <input type="checkbox" className="h-4 w-4 accent-brand-500" checked={enabled}
                        onChange={(event) => onOutcomeEnabledChange(outcome, event.target.checked)} />
                      {tr("Enviar este correo", "Send this email")}
                    </label>
                  </div>
                );
              })}
            </div>
            {!(["success", "failure"] as const).some((outcome) => emailResultMessage(messageConfig, outcome).enabled === true) &&
              <p role="alert" className="text-xs text-rose-700 dark:text-rose-300">{tr("Activa al menos un correo.", "Enable at least one email.")}</p>}
          </>
        )}
      </section>

      <section className="space-y-2" aria-label={tr("Destinatarios", "Recipients")}>
        <div className="flex flex-wrap items-baseline justify-between gap-1">
          <h3 className="text-xs font-bold uppercase tracking-wide text-ink-muted">{tr("2. Destinatarios", "2. Recipients")}</h3>
          {messageConfig.message_mode === "by_result" && (
            <span className="text-xs text-ink-secondary">
              {independentRecipients
                ? (editingFailure ? tr("Del mensaje de fallo", "For failure") : tr("Del mensaje de éxito", "For success"))
                : tr("Comunes a ambos mensajes", "Shared by both messages")}
            </span>
          )}
        </div>
        {messageConfig.message_mode === "by_result" && (
          <label className="flex items-center gap-2 text-xs font-medium text-ink-secondary">
            <input type="checkbox" className="h-4 w-4 accent-brand-500" checked={!independentRecipients}
              onChange={(event) => onRecipientSharingChange(event.target.checked)} />
            {tr("Usar los mismos destinatarios para éxito y fallo", "Use the same recipients for success and failure")}
          </label>
        )}
        <label className="label" htmlFor="send-email-to">{tr("Para", "To")}</label>
        <input
          id="send-email-to"
          className="input-mono"
          value={Array.isArray(config.to) ? (config.to as string[]).join(", ") : ((config.to as string) ?? "")}
          onChange={(event) => setCfg("to", event.target.value)}
          placeholder="juan.perez, maria.gomez"
        />
        <CorporateRecipientsPreview label={tr("Para", "To")} value={config.to} />
        <p className="text-xs text-ink-muted">
          {tr("Escribe usuarios o correos separados por coma. Sin dominio se usa", "Enter users or emails separated by commas. Without a domain, uses")} {CORPORATE_EMAIL_SUFFIX}.
        </p>
      </section>

      <div className="grid gap-3 md:grid-cols-2">
        <div>
          <label className="label" htmlFor="send-email-cc">{tr("CC", "CC")}</label>
          <input
            id="send-email-cc"
            className="input-mono mt-1"
            value={Array.isArray(config.cc) ? (config.cc as string[]).join(", ") : ((config.cc as string) ?? "")}
            onChange={(event) => setCfg("cc", event.target.value)}
            placeholder="equipo.riesgos"
          />
          <CorporateRecipientsPreview label="CC" value={config.cc} />
        </div>
        <div>
          <label className="label" htmlFor="send-email-bcc">{tr("CCO (copia oculta)", "BCC (blind copy)")}</label>
          <input
            id="send-email-bcc"
            className="input-mono mt-1"
            value={
              Array.isArray(config.hidden_recipients ?? config.bcc)
                ? ((config.hidden_recipients ?? config.bcc) as string[]).join(", ")
                : (((config.hidden_recipients ?? config.bcc) as string) ?? "")
            }
            onChange={(event) => setCfg("hidden_recipients", event.target.value)}
            placeholder="auditoria.operativa"
          />
          <CorporateRecipientsPreview label={tr("CCO", "BCC")} value={config.hidden_recipients ?? config.bcc} />
        </div>
      </div>

      <h3 className="border-t border-line pt-3 text-xs font-bold uppercase tracking-wide text-ink-muted">
        {messageConfig.message_mode === "by_result"
          ? (editingFailure ? tr("3. Mensaje de fallo", "3. Failure message") : tr("3. Mensaje de éxito", "3. Success message"))
          : tr("3. Mensaje", "3. Message")}
      </h3>
      {messageConfig.message_mode === "by_result" && emailResultMessage(messageConfig, activeOutcome).enabled !== true && (
        <p className="text-xs font-medium text-amber-700 dark:text-amber-300">{tr("Este correo está desactivado: puedes editarlo, pero no se enviará.", "This email is off: you can edit it, but it will not be sent.")}</p>
      )}

      <div>
        <label className="label" htmlFor="send-email-subject">{tr("Asunto", "Subject")}</label>
        <input
          data-config-field="subject" id="send-email-subject"
          className="input mt-1"
          value={(config.subject as string) ?? ""}
          onChange={(event) => setCfg("subject", event.target.value)}
          placeholder={editingFailure
            ? tr("Revisar ejecución del flujo $fechahoy", "Review workflow run $fechahoy")
            : tr("Resultado del flujo $fechahoy", "Workflow result $fechahoy")}
        />
        <NodeVariableCheck value={config.subject} />
      </div>

      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="label" htmlFor="send-email-body">{tr("Cuerpo del mensaje", "Message body")}</label>
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-2 rounded-lg border border-line bg-bg-input px-2.5 py-1.5 text-xs font-semibold text-ink-secondary">
              <input
                type="checkbox"
                className="h-4 w-4 accent-brand-500"
                checked={config.html !== false}
                onChange={(event) => setCfg("html", event.target.checked)}
              />
              HTML
            </label>
            <button
              type="button"
              className="btn-secondary"
              onClick={onOpenBodyPreview}
              title={tr("Previsualizar el cuerpo con parámetros resueltos", "Preview body with resolved parameters")}
            >
              <Eye className="h-4 w-4" />
              {tr("Previsualizar", "Preview")}
            </button>
          </div>
        </div>
        <textarea
          data-config-field="body" id="send-email-body"
          className="input-mono mt-1 min-h-[180px]"
          rows={8}
          value={(config.body as string) ?? ""}
          onChange={(event) => setCfg("body", event.target.value)}
          placeholder={editingFailure ? tr(
            "Hola,\n\nEl proceso presentó un error. Revisa el detalle de la ejecución.",
            "Hi,\n\nThe process failed. Please review the execution details.",
          ) : tr(
            "Hola,\n\nEl flujo terminó correctamente para $fechahoy.",
            "Hi,\n\nThe workflow completed successfully for $fechahoy.",
          )}
        />
        <NodeVariableCheck value={config.body} />
        <div className="helper">
          {tr(
            "Puedes escribir texto simple o HTML. La previsualización resuelve parámetros como $fechahoy antes de renderizar.",
            "You can write plain text or HTML. The preview resolves parameters such as $fechahoy before rendering.",
          )}
        </div>
      </div>

      {ingestionTableOptions.length > 0 && (
        <div className="rounded-xl border border-violet-400/25 bg-violet-500/5 p-3">
          <div className="flex items-start gap-3">
            <div className="rounded-lg bg-violet-500/10 p-2 text-violet-600 dark:text-violet-200">
              <Table2 className="h-4 w-4" />
            </div>
            <div>
              <div className="text-sm font-semibold text-ink-primary">
                {tr("Reportes de ingestas y calidad", "Ingestion and quality reports")}
              </div>
              <p className="mt-1 text-xs leading-5 text-ink-secondary">
                {tr(
                  "Elige cómo compartir cada resultado. Dagflow inserta la tabla al final del cuerpo o adjunta el reporte HTML automáticamente.",
                  "Choose how to share each result. Dagflow inserts the table at the end of the body or attaches the HTML report automatically.",
                )}
              </p>
            </div>
          </div>
          <div className="mt-3 space-y-2">
            {ingestionTableOptions.map((option) => {
              const includedInBody = bodyTableNodeKeys.includes(option.nodeId);
              const attached = attachmentNodeKeys.includes(option.nodeId);
              const attachmentBlocked = attachmentUnsafeRecipients.length > 0 && !attached;
              return (
                <div key={option.nodeId} className="rounded-lg border border-line bg-bg-panel p-3">
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-ink-primary">{option.label}</div>
                    <div className="mt-0.5 text-[11px] text-ink-muted">
                      {tr("Resultado generado durante esta ejecución", "Result generated during this execution")}
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button
                      type="button"
                      className={includedInBody ? "btn-primary" : "btn-secondary"}
                      onClick={() => setBodyTableNode(option.nodeId, !includedInBody)}
                    >
                      {includedInBody ? <CheckCircle2 className="h-4 w-4" /> : <Table2 className="h-4 w-4" />}
                      {includedInBody
                        ? tr("Tabla incluida", "Table included")
                        : tr("Incluir tabla en mensaje", "Include table in message")}
                    </button>
                    <button
                      type="button"
                      className={attached ? "btn-primary" : "btn-secondary"}
                      disabled={attachmentBlocked}
                      onClick={() => setAttachmentNode(option.nodeId, !attached)}
                      title={attachmentBlocked ? tr("Bloqueado por destinatarios externos", "Blocked by external recipients") : undefined}
                    >
                      {attached ? <CheckCircle2 className="h-4 w-4" /> : <FileCode2 className="h-4 w-4" />}
                      {attached ? tr("Reporte adjunto", "Report attached") : tr("Adjuntar reporte", "Attach report")}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="rounded-xl border border-line bg-bg-hover/20 p-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-sky-400/25 bg-sky-500/10 text-sky-600 dark:text-sky-300">
              <FileCode2 className="h-4 w-4 text-sky-500" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-semibold text-ink-primary">
                {tr("Adjuntos del flujo", "Flow attachments")}
              </div>
              <p className="mt-1 text-xs leading-5 text-ink-secondary">
                {tr(
                  "Dagflow detecta todos los nodos anteriores del pipeline que puedan generar HTML o reportes y adjunta sus archivos cacheados al enviar.",
                  "Dagflow detects every previous node in the pipeline that can generate HTML or reports and attaches its cached files when sending.",
                )}
              </p>
            </div>
          </div>
          <span className="rounded-md border border-line bg-bg-input px-2 py-1 text-[11px] font-semibold text-ink-muted">
            {effectiveAttachmentCount} {tr("listo(s)", "ready")}
          </span>
        </div>

        <div className={`mt-3 rounded-lg border px-3 py-2 text-xs ${totalTone}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold uppercase tracking-[0.12em]">
              {tr("Total adjuntos", "Total attachments")}
            </span>
            <span className="font-mono font-bold">
              {formatAttachmentBytes(attachmentTotalBytes)} / {formatAttachmentBytes(attachmentLimitBytes)}
            </span>
          </div>
          <div className="mt-1 leading-5">
            {attachmentLimitExceeded
              ? tr(
                  "El envío queda bloqueado hasta reducir adjuntos por debajo de 20 MB.",
                  "Sending is blocked until attachments are reduced below 20 MB.",
                )
              : externalAttachmentBlocked
                ? tr(
                    `Adjuntos bloqueados porque hay destinatarios fuera de ${ATTACHMENT_SAFE_EMAIL_DOMAIN_LABEL}.`,
                    `Attachments are blocked because some recipients are outside ${ATTACHMENT_SAFE_EMAIL_DOMAIN_LABEL}.`,
                  )
                : attachmentNearLimit
                  ? tr("Cerca del límite permitido para el correo.", "Close to the allowed email limit.")
                  : attachmentHasUnknownSize
                    ? tr(
                        "Hay adjuntos con peso pendiente; el backend validará antes de enviar.",
                        "Some attachments have unknown size; the backend validates before sending.",
                      )
                    : tr("Solo considera los adjuntos seleccionados.", "Only selected attachments are counted.")}
          </div>
        </div>

        {externalAttachmentBlocked && (
          <div className="mt-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100">
            <div className="flex items-start gap-2">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <div className="font-semibold">
                  {tr("Adjuntos deshabilitados por dominio externo", "Attachments disabled by external domain")}
                </div>
                <div className="mt-0.5">{attachmentUnsafeRecipients.join(", ")}</div>
              </div>
            </div>
          </div>
        )}

        <div className="mt-3 rounded-lg border border-violet-400/25 bg-violet-500/5 p-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-2">
              <File className="mt-0.5 h-4 w-4 shrink-0 text-violet-500" />
              <div>
                <div className="text-xs font-bold uppercase tracking-wider text-violet-700 dark:text-violet-200">
                  {tr("Archivos locales", "Local files")}
                </div>
                <p className="mt-1 text-xs leading-5 text-ink-secondary">
                  {tr(
                    "Puedes agregar varios archivos del equipo. Ejecutables, scripts, accesos directos, imágenes de disco y documentos con macros se rechazan también en el backend.",
                    "You can add multiple files from this machine. Executables, scripts, shortcuts, disk images, and macro-enabled documents are also rejected by the backend.",
                  )}
                </p>
              </div>
            </div>
            <button
              type="button"
              className="btn-secondary shrink-0"
              disabled={pickingLocalAttachment || externalAttachmentBlocked}
              onClick={onPickLocalAttachment}
            >
              {pickingLocalAttachment ? <Loader2 className="h-4 w-4 animate-spin" /> : <FolderOpen className="h-4 w-4" />}
              {tr("Agregar archivo", "Add file")}
            </button>
          </div>
          {localAttachmentPaths.length > 0 && (
            <div className="mt-3 space-y-2">
              {localAttachmentPaths.map((path) => (
                <div key={path} className="flex items-center gap-2 rounded-md border border-line bg-bg-panel px-2.5 py-2">
                  <File className="h-4 w-4 shrink-0 text-violet-500" />
                  <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-ink-secondary" title={path}>{path}</span>
                  <button
                    type="button"
                    className="rounded-md p-1 text-ink-muted transition hover:bg-rose-500/10 hover:text-rose-500"
                    onClick={() => onRemoveLocalAttachment(path)}
                    title={tr("Quitar archivo", "Remove file")}
                    aria-label={tr("Quitar archivo", "Remove file")}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
          {localAttachmentError && (
            <div className="mt-3 rounded-md border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-200">
              {localAttachmentError}
            </div>
          )}
        </div>

        {selectedAttachmentOptions.length > 0 && (
          <div className="mt-3 rounded-lg border border-sky-400/20 bg-sky-500/5 p-2">
            <div className="flex items-center justify-between gap-2">
              <div className="text-[10px] font-bold uppercase tracking-wider text-sky-700 dark:text-sky-200">
                {tr("Adjuntos seleccionados", "Selected attachments")}
              </div>
              <CheckCircle2 className="h-4 w-4 text-emerald-500" />
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              {selectedAttachmentOptions.map((option) => (
                <div
                  key={option.nodeId}
                  className="flex max-w-full flex-wrap items-center gap-2 rounded-lg border border-sky-300/40 bg-bg-panel px-2.5 py-2 text-xs shadow-sm"
                >
                  <FileCode2 className="h-4 w-4 shrink-0 text-sky-500" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-semibold text-ink-primary">{option.label}</div>
                    <div className="font-mono text-[10px] text-ink-muted">{option.nodeId}</div>
                  </div>
                  <span className="rounded-md border border-line bg-bg-input px-2 py-1 font-mono text-[10px] font-semibold text-ink-muted">
                    {option.detectedPath
                      ? formatAttachmentBytes(option.detectedBytes)
                      : option.reportBytes
                        ? `${tr("reporte", "report")} ${formatAttachmentBytes(option.reportBytes)}`
                        : tr("sin HTML", "no HTML")}
                  </span>
                  <button
                    type="button"
                    className={[
                      "inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2 py-1 text-[10px] font-semibold transition",
                      option.detectedPath
                        ? "border-sky-300/45 bg-sky-500/10 text-sky-700 hover:bg-sky-500/15 disabled:opacity-60 dark:text-sky-200"
                        : "cursor-not-allowed border-line bg-bg-input text-ink-muted opacity-70",
                    ].join(" ")}
                    disabled={Boolean(option.detectedPath && previewingAttachmentPath === option.detectedPath)}
                    aria-disabled={!option.detectedPath}
                    onClick={() => {
                      if (!option.detectedPath) return;
                      previewAttachmentHtml.mutate({ path: option.detectedPath, label: option.label });
                    }}
                    title={
                      option.detectedPath
                        ? tr("Previsualizar HTML", "Preview HTML")
                        : tr(
                            "Este nodo aun no tiene HTML cacheado para previsualizar.",
                            "This node does not have cached HTML to preview yet.",
                          )
                    }
                  >
                    {option.detectedPath && previewingAttachmentPath === option.detectedPath ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Eye className="h-3.5 w-3.5" />
                    )}
                    {option.detectedPath && previewingAttachmentPath === option.detectedPath
                      ? tr("Cargando...", "Loading...")
                      : tr("Previsualizar", "Preview")}
                  </button>
                  <button
                    type="button"
                    className="rounded-md p-1 text-ink-muted transition hover:bg-rose-500/10 hover:text-rose-500"
                    onClick={() => setAttachmentNode(option.nodeId, false)}
                    aria-label={tr("Quitar adjunto", "Remove attachment")}
                    title={tr("Quitar adjunto", "Remove attachment")}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {attachmentPreviewError && (
          <div className="mt-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
            {attachmentPreviewError}
          </div>
        )}

        <div className="mt-3 rounded-lg border border-line bg-bg-panel">
          <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-2">
            <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted">
              {tr("Nodos disponibles", "Available nodes")}
            </div>
            <span className="rounded-full bg-bg-input px-2 py-0.5 text-[10px] font-semibold text-ink-muted">
              {flowAttachmentOptions.length} {tr("en pipeline", "in pipeline")}
            </span>
          </div>
          <div className="grid max-h-60 gap-2 overflow-auto p-2">
            {flowAttachmentOptions.length ? (
              flowAttachmentOptions.map((option) => {
                const selected = attachmentNodeKeys.includes(option.nodeId);
                return (
                  <label
                    key={option.nodeId}
                    className={[
                      "flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 text-xs transition",
                      selected
                        ? "border-sky-300/50 bg-sky-500/10 text-ink-primary"
                        : "border-line bg-bg-hover/20 text-ink-secondary hover:border-sky-300/35 hover:bg-sky-500/5 hover:text-ink-primary",
                    ].join(" ")}
                  >
                    <input
                      type="checkbox"
                      className="sr-only"
                      checked={selected}
                      disabled={attachmentUnsafeRecipients.length > 0 && !selected}
                      onChange={(event) => setAttachmentNode(option.nodeId, event.target.checked)}
                    />
                    <span
                      className={[
                        "flex h-8 w-8 shrink-0 items-center justify-center rounded-md border",
                        selected
                          ? "border-sky-300/50 bg-sky-500/15 text-sky-600 dark:text-sky-200"
                          : "border-line bg-bg-input text-ink-muted",
                      ].join(" ")}
                    >
                      <FileCode2 className="h-4 w-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold">{option.label}</span>
                      <span className="mt-0.5 block truncate font-mono text-[10px] text-ink-muted">
                        {option.nodeId}
                      </span>
                    </span>
                    <span className="rounded border border-line bg-bg-input px-1.5 py-0.5 font-mono text-[10px] text-ink-muted">
                      {"detectedKind" in option && option.detectedKind && option.detectedKind !== "unknown"
                        ? option.detectedKind
                        : option.type}
                    </span>
                    <span className="rounded border border-line bg-bg-input px-1.5 py-0.5 font-mono text-[10px] text-ink-muted">
                      {option.detectedPath
                        ? formatAttachmentBytes(option.detectedBytes)
                        : option.reportBytes
                          ? formatAttachmentBytes(option.reportBytes)
                          : tr("sin peso", "no size")}
                    </span>
                    <button
                      type="button"
                      className={[
                        "inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2 py-1 text-[10px] font-semibold transition",
                        option.detectedPath
                          ? "border-sky-300/45 bg-sky-500/10 text-sky-700 hover:bg-sky-500/15 disabled:opacity-60 dark:text-sky-200"
                          : "cursor-not-allowed border-line bg-bg-input text-ink-muted opacity-70",
                      ].join(" ")}
                      disabled={Boolean(option.detectedPath && previewingAttachmentPath === option.detectedPath)}
                      aria-disabled={!option.detectedPath}
                      onClick={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        if (!option.detectedPath) return;
                        previewAttachmentHtml.mutate({ path: option.detectedPath, label: option.label });
                      }}
                      title={
                        option.detectedPath
                          ? tr("Previsualizar HTML", "Preview HTML")
                          : tr(
                              "Este nodo aun no tiene HTML cacheado para previsualizar.",
                              "This node does not have cached HTML to preview yet.",
                            )
                      }
                    >
                      {option.detectedPath && previewingAttachmentPath === option.detectedPath ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" />
                      )}
                      {option.detectedPath && previewingAttachmentPath === option.detectedPath
                        ? tr("Cargando...", "Loading...")
                        : tr("Previsualizar", "Preview")}
                    </button>
                    {selected ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
                    ) : attachmentUnsafeRecipients.length > 0 ? (
                      <span className="rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-[10px] font-semibold text-amber-700 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
                        {tr("Bloqueado", "Blocked")}
                      </span>
                    ) : (
                      <span className="rounded-md border border-line bg-bg-input px-2 py-1 text-[10px] font-semibold text-ink-muted">
                        {tr("Adjuntar", "Attach")}
                      </span>
                    )}
                  </label>
                );
              })
            ) : (
              <div className="rounded-lg border border-dashed border-line px-3 py-6 text-center text-xs text-ink-muted">
                {tr("Conecta nodos que generen HTML o reportes antes del correo.", "Connect nodes that generate HTML or reports before the email.")}
              </div>
            )}
          </div>
        </div>

        <div className="mt-2 text-[11px] leading-5 text-ink-muted">
          {tr(
            "Los reportes anteriores quedan disponibles aquí; Dagflow solo adjunta los que marques.",
            "Previous reports are available here; Dagflow only attaches the ones you check.",
          )}
        </div>
      </div>

      {Boolean(config.from || config.mailbox || config.smtp_host || config.connection_id) && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-200">
          {tr(
            "Este nodo tiene campos antiguos guardados, pero ya no se usarán para enviar. Al guardar, Dagflow usará el motor corporativo actual y estos valores quedarán ignorados.",
            "This node still has legacy fields saved, but they are no longer used for sending. After saving, Dagflow uses the current corporate mail engine and ignores those values.",
          )}
        </div>
      )}
    </div>
  );
}
