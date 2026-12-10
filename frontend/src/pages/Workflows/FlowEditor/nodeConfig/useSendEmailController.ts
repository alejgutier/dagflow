import { useEffect, useMemo, useState, type Dispatch, type SetStateAction } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";

import { friendlyErrorMessage } from "../../../../lib/errors";
import { emailsOutsideAttachmentSafeDomains } from "../../../../lib/corporateEmail";
import { EtlApi, ExecutionsApi, ProjectsApi } from "../../../../lib/api";
import type { EtlAttachmentOption, NodeFormState } from "./types";
import { changeEmailMessageMode, changeEmailRecipientSharing, EMAIL_MESSAGE_DEFAULTS, EMAIL_RECIPIENT_KEYS, emailEditorConfig, emailHasBlockedExternalAttachments, emailResultMessage, enabledEmailConfigs, updateEmailMessage, type EmailOutcome } from "./emailMessages";
import {
  emailBodyTableNodeKeys,
  SEND_EMAIL_ATTACHMENT_LIMIT_BYTES,
  SEND_EMAIL_ATTACHMENT_WARN_BYTES,
  unsafeEmailAttachmentExtension,
} from "./email";

type Translate = (es: string, en: string) => string;

interface UseSendEmailControllerParams {
  emailAttachmentOptions?: EtlAttachmentOption[];
  etlInputOptions: EtlAttachmentOption[];
  initialSignature: string;
  open: boolean;
  setCfg: (key: string, value: unknown) => void;
  setState: Dispatch<SetStateAction<NodeFormState>>;
  state: NodeFormState;
  tr: Translate;
  type: string;
}

export function useSendEmailController({
  emailAttachmentOptions,
  etlInputOptions,
  initialSignature,
  open,
  setCfg: setRootCfg,
  setState,
  state,
  tr,
  type,
}: UseSendEmailControllerParams) {
  const [selectedOutcome, setActiveOutcome] = useState<EmailOutcome | null>(null);
  const activeOutcome: EmailOutcome = selectedOutcome ?? (emailResultMessage(state.config, "success").enabled !== true && emailResultMessage(state.config, "failure").enabled === true ? "failure" : "success");
  const config = useMemo(() => emailEditorConfig(state.config, activeOutcome), [state.config, activeOutcome]);
  const setCfg = (key: string, value: unknown) => {
    if (state.config.message_mode === "by_result" && (key in EMAIL_MESSAGE_DEFAULTS ||
      (state.config.share_recipients === false && EMAIL_RECIPIENT_KEYS.includes(key)))) {
      setState((current) => ({ ...current, config: updateEmailMessage(current.config, activeOutcome, key, value) }));
    } else setRootCfg(key, value);
  };
  const [attachmentPreviewError, setAttachmentPreviewError] = useState<string | null>(null);
  const [previewingAttachmentPath, setPreviewingAttachmentPath] = useState<string | null>(null);
  const [attachmentHtmlPreview, setAttachmentHtmlPreview] = useState<{ path: string; label: string; html: string } | null>(null);
  const [emailBodyPreviewOpen, setEmailBodyPreviewOpen] = useState(false);
  const [localAttachmentError, setLocalAttachmentError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setActiveOutcome(null);
    setEmailBodyPreviewOpen(false);
    setAttachmentHtmlPreview(null);
    setAttachmentPreviewError(null);
    setPreviewingAttachmentPath(null);
    setLocalAttachmentError(null);
  }, [initialSignature, open]);

  useEffect(() => {
    if (!open || type !== "send_email") return;
    const legacyAttachmentNodeKeys = state.config.html_attachment_node_keys;
    if (legacyAttachmentNodeKeys === undefined) return;
    setState((current) => {
      const config = { ...current.config };
      const currentLegacyNodeKeys = config.html_attachment_node_keys;
      delete config.html_attachment_node_keys;
      if (config.attachment_node_keys === undefined && currentLegacyNodeKeys !== undefined) {
        config.attachment_node_keys = currentLegacyNodeKeys;
      }
      return { ...current, config };
    });
  }, [open, setState, state.config.html_attachment_node_keys, type]);

  const localAttachmentPaths = useMemo(() => {
    if (type !== "send_email") return [];
    const value = config.attachments;
    const paths = Array.isArray(value)
      ? value.map(String)
      : String(value ?? "").split(/[\n,;]+/);
    return [...new Set(paths.map((item) => item.trim()).filter(Boolean))];
  }, [config.attachments, type]);

  const pickLocalAttachment = useMutation({
    mutationFn: (target: { outcome: EmailOutcome | null; paths: string[] }) => ProjectsApi.pickFile(target.paths.at(-1) ?? null),
    onMutate: () => setLocalAttachmentError(null),
    onSuccess: (result, target) => {
      const path = String(result.path ?? "").trim();
      if (!path) {
        if (result.error) setLocalAttachmentError(result.error);
        return;
      }
      const unsafeExtension = unsafeEmailAttachmentExtension(path);
      if (unsafeExtension) {
        setLocalAttachmentError(
          tr(
            `El tipo ${unsafeExtension} está bloqueado por seguridad.`,
            `${unsafeExtension} files are blocked for security.`,
          ),
        );
        return;
      }
      setState((current) => ({ ...current, config: updateEmailMessage(current.config, target.outcome, "attachments", [...new Set([...target.paths, path])]) }));
    },
    onError: (error: unknown) => {
      setLocalAttachmentError(
        friendlyErrorMessage(error, tr("No se pudo abrir el selector de archivos.", "Could not open the file picker.")),
      );
    },
  });

  const attachmentNodeKeys = useMemo(() => {
    if (type !== "send_email") return [];
    const value = config.attachment_node_keys;
    return Array.isArray(value)
      ? (value as unknown[]).map(String).filter(Boolean)
      : String(value ?? "")
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean);
  }, [config.attachment_node_keys, type]);

  const flowAttachmentOptions = useMemo<EtlAttachmentOption[]>(() => {
    if (type !== "send_email") return [];
    if (emailAttachmentOptions) return emailAttachmentOptions;
    return etlInputOptions.map((option) => ({
      nodeId: option.nodeId,
      label: option.label,
      type: option.type,
      config: option.config,
      detectedPath: null,
      detectedBytes: null,
      reportBytes: null,
      detectedKind: "unknown",
    }));
  }, [emailAttachmentOptions, etlInputOptions, type]);

  const selectedAttachmentOptions = useMemo(
    () => flowAttachmentOptions.filter((option) => attachmentNodeKeys.includes(option.nodeId)),
    [attachmentNodeKeys, flowAttachmentOptions],
  );

  const effectiveAttachmentOptions = useMemo(() => {
    const seen = new Set<string>();
    return selectedAttachmentOptions.filter((option) => {
      const path = String(option.detectedPath || "").trim();
      if (!path || seen.has(path)) return false;
      seen.add(path);
      return true;
    });
  }, [selectedAttachmentOptions]);

  const attachmentTotalBytes = effectiveAttachmentOptions.reduce(
    (total, option) => total + (typeof option.detectedBytes === "number" ? option.detectedBytes : 0),
    0,
  );
  const attachmentHasUnknownSize = localAttachmentPaths.length > 0 || effectiveAttachmentOptions.some(
    (option) => typeof option.detectedBytes !== "number",
  );
  const attachmentLimitExceeded = attachmentTotalBytes > SEND_EMAIL_ATTACHMENT_LIMIT_BYTES;
  const attachmentNearLimit =
    !attachmentLimitExceeded && attachmentTotalBytes >= SEND_EMAIL_ATTACHMENT_WARN_BYTES;

  const attachmentUnsafeRecipients = useMemo(() => {
    if (type !== "send_email") return [];
    return emailsOutsideAttachmentSafeDomains([
      Array.isArray(config.to) ? (config.to as string[]) : ((config.to as string | undefined) ?? ""),
      Array.isArray(config.cc) ? (config.cc as string[]) : ((config.cc as string | undefined) ?? ""),
      Array.isArray(config.hidden_recipients ?? config.bcc)
        ? ((config.hidden_recipients ?? config.bcc) as string[])
        : (((config.hidden_recipients ?? config.bcc) as string | undefined) ?? ""),
    ]);
  }, [config.bcc, config.cc, config.hidden_recipients, config.to, type]);

  const hasConfiguredAttachments =
    selectedAttachmentOptions.length > 0 ||
    localAttachmentPaths.length > 0 ||
    Boolean(config.auto_attach_upstream_html || config.auto_attach_flow_html);
  const externalAttachmentBlocked =
    type === "send_email" &&
    attachmentUnsafeRecipients.length > 0 &&
    hasConfiguredAttachments;

  const enabledMessages = enabledEmailConfigs(state.config);
  const anyExternalAttachmentBlocked = enabledMessages.some(emailHasBlockedExternalAttachments);
  const anyAttachmentLimitExceeded = enabledMessages.some((message) => {
    const keys = Array.isArray(message.attachment_node_keys) ? message.attachment_node_keys.map(String) : String(message.attachment_node_keys ?? "").split(",");
    const seen = new Set<string>();
    return flowAttachmentOptions.reduce((total, option) => {
      const path = option.detectedPath;
      if (!keys.includes(option.nodeId) || !path || seen.has(path)) return total;
      seen.add(path);
      return total + (option.detectedBytes ?? 0);
    }, 0) > SEND_EMAIL_ATTACHMENT_LIMIT_BYTES;
  });

  const previewAttachmentHtml = useMutation({
    mutationFn: ({ path, label }: { path: string; label: string }) =>
      EtlApi.previewCacheHtml(path).then((html) => ({ path, label, html })),
    onMutate: ({ path }) => {
      setAttachmentPreviewError(null);
      setPreviewingAttachmentPath(path);
    },
    onSuccess: (preview) => {
      setAttachmentHtmlPreview(preview);
    },
    onError: (error: unknown) => {
      setAttachmentPreviewError(
        friendlyErrorMessage(error, tr("No se pudo previsualizar el HTML.", "Could not preview the HTML.")),
      );
    },
    onSettled: () => setPreviewingAttachmentPath(null),
  });

  const selectedBodyTableKeys = emailBodyTableNodeKeys(config.body_table_node_keys);
  const previewSources = selectedBodyTableKeys.flatMap((nodeId) => {
    const option = flowAttachmentOptions.find((item) => item.nodeId === nodeId);
    if (!option?.reportExecutionId || !["table_ingestion_stats", "data_quality_lz"].includes(option.type)) return [];
    return [{ nodeId, label: option.label, executionId: option.reportExecutionId }];
  });
  const tableKey = config.html !== false ? "html_table" : "text_table";
  const bodyTableQuery = useQuery({
    queryKey: ["send-email-body-tables", tableKey, previewSources],
    enabled: open && type === "send_email" && emailBodyPreviewOpen && previewSources.length > 0,
    placeholderData: undefined,
    queryFn: async () => {
      const results = await Promise.all(previewSources.map(async ({ nodeId, label, executionId }) => {
        const xcoms = await ExecutionsApi.xcoms(executionId, nodeId).catch(() => []);
        const value = xcoms.find((xcom) => xcom.key === tableKey)?.value;
        return typeof value === "string" && value.trim() ? [{ label, value: value.trim() }] : [];
      }));
      return results.flat();
    },
  });

  return {
    config,
    anyExternalAttachmentBlocked,
    anyAttachmentLimitExceeded,
    activeOutcome,
    setActiveOutcome: (outcome: EmailOutcome) => {
      setActiveOutcome(outcome);
      setEmailBodyPreviewOpen(false);
      setLocalAttachmentError(null);
    },
    setMessageMode: (enabled: boolean) => setState((current) => ({ ...current, config: changeEmailMessageMode(current.config, enabled) })),
    setRecipientSharing: (shared: boolean) => setState((current) => ({ ...current, config: changeEmailRecipientSharing(current.config, shared) })),
    setOutcomeEnabled: (outcome: EmailOutcome, enabled: boolean) => setState((current) => ({ ...current, config: updateEmailMessage(current.config, outcome, "enabled", enabled) })),
    attachmentHasUnknownSize,
    attachmentHtmlPreview,
    attachmentLimitBytes: SEND_EMAIL_ATTACHMENT_LIMIT_BYTES,
    attachmentLimitExceeded,
    attachmentNearLimit,
    attachmentNodeKeys,
    attachmentPreviewError,
    attachmentTotalBytes,
    attachmentUnsafeRecipients,
    closeAttachmentPreview: () => setAttachmentHtmlPreview(null),
    closeBodyPreview: () => setEmailBodyPreviewOpen(false),
    effectiveAttachmentCount: effectiveAttachmentOptions.length + localAttachmentPaths.length,
    emailBodyPreviewOpen,
    bodyTablePreview: {
      count: selectedBodyTableKeys.length,
      loading: bodyTableQuery.isFetching,
      tables: bodyTableQuery.data ?? [],
    },
    externalAttachmentBlocked,
    flowAttachmentOptions,
    localAttachmentError,
    localAttachmentPaths,
    openBodyPreview: () => setEmailBodyPreviewOpen(true),
    pickLocalAttachment: { ...pickLocalAttachment, mutate: () => pickLocalAttachment.mutate({
      outcome: state.config.message_mode === "by_result" ? activeOutcome : null, paths: localAttachmentPaths,
    }) },
    previewAttachmentHtml,
    previewingAttachmentPath,
    selectedAttachmentOptions,
    removeLocalAttachment: (path: string) =>
      setCfg("attachments", localAttachmentPaths.filter((item) => item !== path)),
    setCfg,
  };
}
