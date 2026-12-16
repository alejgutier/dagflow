import type { ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Trash2 } from "lucide-react";

import { Modal } from "./Modal";

type ConfirmTone = "danger" | "warning" | "primary";

const toneStyles: Record<
  ConfirmTone,
  { icon: typeof AlertTriangle; iconClass: string; buttonClass: string }
> = {
  danger: {
    icon: Trash2,
    iconClass: "border-rose-500/25 bg-rose-500/10 text-rose-300",
    buttonClass: "btn-danger",
  },
  warning: {
    icon: AlertTriangle,
    iconClass: "border-amber-500/25 bg-amber-500/10 text-amber-300",
    buttonClass:
      "inline-flex items-center justify-center gap-2 rounded-lg border border-amber-500/35 bg-amber-500/15 px-4 py-2 text-sm font-semibold text-amber-200 transition-colors hover:bg-amber-500/25 disabled:cursor-not-allowed disabled:opacity-60",
  },
  primary: {
    icon: CheckCircle2,
    iconClass: "border-brand-500/25 bg-brand-500/10 text-brand-300",
    buttonClass: "btn-primary",
  },
};

export function ConfirmDialog({
  open,
  title,
  description,
  details,
  confirmLabel = "Confirmar",
  cancelLabel = "Cancelar",
  tone = "danger",
  loading = false,
  zIndexClassName,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: string;
  description: string;
  details?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: ConfirmTone;
  loading?: boolean;
  zIndexClassName?: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const style = toneStyles[tone];
  const Icon = style.icon;

  return (
    <Modal
      open={open}
      onClose={loading ? () => undefined : onCancel}
      title={title}
      widthClassName="max-w-md"
      zIndexClassName={zIndexClassName}
      closeOnBackdrop={!loading}
      closeOnEscape={!loading}
      footer={
        <>
          <button className="btn-secondary" type="button" onClick={onCancel} disabled={loading}>
            {cancelLabel}
          </button>
          <button className={style.buttonClass} type="button" onClick={onConfirm} disabled={loading}>
            {confirmLabel}
          </button>
        </>
      }
    >
      <div className="flex gap-3">
        <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${style.iconClass}`}>
          <Icon className="h-5 w-5" />
        </div>
        <p className="text-sm leading-6 text-ink-secondary">{description}</p>
      </div>
      {details && <div className="mt-3">{details}</div>}
    </Modal>
  );
}
