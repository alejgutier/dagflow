import { useEffect, useMemo, useState, type Dispatch, type SetStateAction } from "react";
import { useMutation } from "@tanstack/react-query";

import { friendlyErrorMessage } from "../../../../lib/errors";
import { emailsOutsideAttachmentSafeDomains } from "../../../../lib/corporateEmail";
import { EtlApi, ProjectsApi } from "../../../../lib/api";
import type { EtlAttachmentOption, NodeFormState } from "./types";
import {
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
  setCfg,
  setState,
  state,
  tr,
  type,
}: UseSendEmailControllerParams) {
  const [attachmentPreviewError, setAttachmentPreviewError] = useState<string | null>(null);
  const [previewingAttachmentPath, setPreviewingAttachmentPath] = useState<string | null>(null);
  const [attachmentHtmlPreview, setAttachmentHtmlPreview] = useState<{ path: string; label: string; html: string } | null>(null);
  const [emailBodyPreviewOpen, setEmailBodyPreviewOpen] = useState(false);
  const [localAttachmentError, setLocalAttachmentError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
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
    const value = state.config.attachments;
    const paths = Array.isArray(value)
      ? value.map(String)
      : String(value ?? "").split(/[\n,;]+/);
    return [...new Set(paths.map((item) => item.trim()).filter(Boolean))];
  }, [state.config.attachments, type]);

  const pickLocalAttachment = useMutation({
    mutationFn: () => ProjectsApi.pickFile(localAttachmentPaths.at(-1) ?? null),
    onMutate: () => setLocalAttachmentError(null),
    onSuccess: (result) => {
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
      setCfg("attachments", [...new Set([...localAttachmentPaths, path])]);
    },
    onError: (error: unknown) => {
      setLocalAttachmentError(
        friendlyErrorMessage(error, tr("No se pudo abrir el selector de archivos.", "Could not open the file picker.")),
      );
    },
  });

  const attachmentNodeKeys = useMemo(() => {
    if (type !== "send_email") return [];
    const value = state.config.attachment_node_keys;
    return Array.isArray(value)
      ? (value as unknown[]).map(String).filter(Boolean)
      : String(value ?? "")
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean);
  }, [state.config.attachment_node_keys, type]);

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
      Array.isArray(state.config.to) ? (state.config.to as string[]) : ((state.config.to as string | undefined) ?? ""),
      Array.isArray(state.config.cc) ? (state.config.cc as string[]) : ((state.config.cc as string | undefined) ?? ""),
      Array.isArray(state.config.hidden_recipients ?? state.config.bcc)
        ? ((state.config.hidden_recipients ?? state.config.bcc) as string[])
        : (((state.config.hidden_recipients ?? state.config.bcc) as string | undefined) ?? ""),
    ]);
  }, [state.config.bcc, state.config.cc, state.config.hidden_recipients, state.config.to, type]);

  const hasConfiguredAttachments =
    selectedAttachmentOptions.length > 0 ||
    localAttachmentPaths.length > 0 ||
    Boolean(state.config.auto_attach_upstream_html || state.config.auto_attach_flow_html);
  const externalAttachmentBlocked =
    type === "send_email" &&
    attachmentUnsafeRecipients.length > 0 &&
    hasConfiguredAttachments;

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

  return {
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
    externalAttachmentBlocked,
    flowAttachmentOptions,
    localAttachmentError,
    localAttachmentPaths,
    openBodyPreview: () => setEmailBodyPreviewOpen(true),
    pickLocalAttachment,
    previewAttachmentHtml,
    previewingAttachmentPath,
    selectedAttachmentOptions,
    removeLocalAttachment: (path: string) =>
      setCfg("attachments", localAttachmentPaths.filter((item) => item !== path)),
    setCfg,
  };
}
