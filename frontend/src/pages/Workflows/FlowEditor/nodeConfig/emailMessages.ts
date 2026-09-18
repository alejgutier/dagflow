import { emailsOutsideAttachmentSafeDomains } from "../../../../lib/corporateEmail";

export type EmailOutcome = "success" | "failure";
type Config = Record<string, unknown>;
export const EMAIL_RECIPIENT_KEYS = ["to", "recipients", "cc", "copy_recipients", "hidden_recipients", "bcc"];

export function emailRecipientFields(config: Config): Config {
  return {
    to: config.to ?? config.recipients ?? "",
    cc: config.cc ?? config.copy_recipients ?? "",
    hidden_recipients: config.hidden_recipients ?? config.bcc ?? "",
  };
}

export function changeEmailRecipientSharing(config: Config, shared: boolean): Config {
  if (shared) return { ...config, share_recipients: true };
  return { ...config, share_recipients: false, result_messages: Object.fromEntries(
    (["success", "failure"] as const).map((outcome) => {
      const message = emailResultMessage(config, outcome);
      // Seed once. Explicitly cleared recipient lists must stay empty.
      const recipients = EMAIL_RECIPIENT_KEYS.some((key) => key in message)
        ? emailRecipientFields(message) : emailRecipientFields(config);
      return [outcome, { ...message, ...recipients }];
    }),
  ) };
}

export const EMAIL_MESSAGE_DEFAULTS: Config = {
  subject: "", body: "", html: true, attachments: [], attachment_node_keys: [],
  html_attachment_node_keys: [], body_table_node_keys: [],
  auto_attach_upstream_html: false, auto_attach_flow_html: false,
};

export function emailResultMessage(config: Config, outcome: EmailOutcome): Config {
  const messages = config.result_messages as Partial<Record<EmailOutcome, Config>> | undefined;
  const message = messages?.[outcome];
  return message && typeof message === "object" && !Array.isArray(message) ? message : {};
}

export function emailEditorConfig(config: Config, outcome: EmailOutcome): Config {
  if (config.message_mode !== "by_result") return config;
  const message = emailResultMessage(config, outcome);
  const common = config.share_recipients === false
    ? { ...Object.fromEntries(Object.entries(config).filter(([key]) => !EMAIL_RECIPIENT_KEYS.includes(key))), ...emailRecipientFields(message) }
    : config;
  return { ...common, ...Object.fromEntries(Object.entries(EMAIL_MESSAGE_DEFAULTS)
    .map(([key, fallback]) => [key, message[key] ?? fallback])) };
}

export function emailHasBlockedExternalAttachments(config: Config): boolean {
  const recipients = Object.values(emailRecipientFields(config)).map((value) =>
    Array.isArray(value) ? value.map(String) : String(value ?? ""));
  const hasAttachments = [config.attachments, config.attachment_node_keys, config.html_attachment_node_keys]
    .some((value) => Array.isArray(value) ? value.length > 0 : Boolean(String(value ?? "").trim())) ||
    Boolean(config.auto_attach_upstream_html || config.auto_attach_flow_html);
  return hasAttachments && emailsOutsideAttachmentSafeDomains(recipients).length > 0;
}

export function enabledEmailConfigs(config: Config): Config[] {
  if (config.message_mode !== "by_result") {
    const { result_messages: _drafts, ...legacy } = config;
    return [legacy];
  }
  return (["success", "failure"] as const)
    .filter((outcome) => emailResultMessage(config, outcome).enabled === true)
    .map((outcome) => {
      const { result_messages: _drafts, ...message } = emailEditorConfig(config, outcome);
      return message;
    });
}

export function updateEmailMessage(config: Config, outcome: EmailOutcome | null, key: string, value: unknown): Config {
  if (!outcome) return { ...config, [key]: value };
  return { ...config, result_messages: {
    success: emailResultMessage(config, "success"), failure: emailResultMessage(config, "failure"),
    [outcome]: { ...emailResultMessage(config, outcome), [key]: value },
  } };
}

export function changeEmailMessageMode(config: Config, enabled: boolean): Config {
  if (!enabled) return { ...config, message_mode: "single" };
  const messages = config.result_messages ?? {
    success: { ...Object.fromEntries(Object.entries(EMAIL_MESSAGE_DEFAULTS)
      .map(([key, fallback]) => [key, config[key] ?? fallback])), enabled: true },
    failure: { ...EMAIL_MESSAGE_DEFAULTS, enabled: false },
  };
  return { ...config, message_mode: "by_result", result_messages: messages };
}

export function normalizeEmailMessage(config: Config): Config {
  const list = (value: unknown) => [...new Set((Array.isArray(value) ? value.map(String) : String(value ?? "").split(/[\n,;]+/))
    .map((value) => value.trim()).filter(Boolean))];
  return {
    ...(EMAIL_RECIPIENT_KEYS.some((key) => key in config) ? emailRecipientFields(config) : {}),
    subject: config.subject ?? "", body: config.body ?? "", html: config.html ?? true,
    attachments: list(config.attachments),
    attachment_node_keys: list(config.attachment_node_keys ?? config.html_attachment_node_keys),
    body_table_node_keys: list(config.body_table_node_keys), auto_attach_upstream_html: false,
  };
}
