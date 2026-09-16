import { useEffect } from "react";
import type { ReactNode } from "react";
import { X } from "lucide-react";

export function Modal({
  open,
  onClose,
  title,
  children,
  footer,
  widthClassName = "max-w-2xl",
  overlayClassName = "p-4 sm:p-8",
  zIndexClassName = "z-50",
  panelOffsetClassName = "mt-12",
  panelClassName = "",
  bodyClassName = "px-5 py-4",
  closeOnBackdrop = true,
  closeOnEscape = true,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  widthClassName?: string;
  overlayClassName?: string;
  zIndexClassName?: string;
  panelOffsetClassName?: string;
  panelClassName?: string;
  bodyClassName?: string;
  closeOnBackdrop?: boolean;
  closeOnEscape?: boolean;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && closeOnEscape) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose, closeOnEscape]);

  if (!open) return null;

  return (
    <div
      className={`fixed inset-0 ${zIndexClassName} flex animate-fade-in items-start justify-center overflow-y-auto bg-slate-950/35 backdrop-blur-md backdrop-saturate-150 dark:bg-slate-950/70 ${overlayClassName}`}
      onClick={() => {
        if (closeOnBackdrop) onClose();
      }}
    >
      <div
        className={`w-full ${widthClassName} ${panelOffsetClassName} ${panelClassName} animate-modal-in overflow-hidden rounded-lg border border-line bg-bg-panel shadow-modal`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-line bg-bg-panel/95 px-5 py-3.5">
          <h2 className="text-[15px] font-semibold tracking-tight text-ink-primary">{title}</h2>
          <button
            onClick={onClose}
            className="rounded-md p-1.5 text-ink-secondary transition-colors hover:bg-bg-hover hover:text-ink-primary"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className={bodyClassName}>{children}</div>
        {footer && (
          <div className="flex items-center justify-end gap-2 border-t border-line bg-bg-base/55 px-5 py-3">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
