import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps } from "react";
import { DraftGuardContext } from "../hooks/useFormDraft";
import { useTr } from "../lib/i18n";
import { ConfirmDialog } from "./ConfirmDialog";
import { Modal } from "./Modal";

export function DraftModal({ onClose, open, children, ...props }: ComponentProps<typeof Modal>) {
  const tr = useTr();
  const discard = useRef<(() => void) | null>(null);
  const [dirty, setDirty] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  const report = useCallback((action: (() => void) | null) => {
    discard.current = action;
    setDirty(Boolean(action));
  }, []);
  const requestClose = useCallback(() => {
    if (discard.current) setConfirming(true);
    else closeRef.current();
  }, []);
  const guard = useMemo(() => ({ report, requestClose }), [report, requestClose]);

  useEffect(() => {
    if (open) return;
    report(null);
    setConfirming(false);
  }, [open, report]);

  useEffect(() => {
    if (!open || !dirty) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [open, dirty]);

  return (
    <DraftGuardContext.Provider value={guard}>
      <Modal {...props} open={open} onClose={requestClose} closeOnEscape={!confirming && props.closeOnEscape !== false}>
        {children}
      </Modal>
      <ConfirmDialog
        open={open && confirming}
        title={tr("Cambios sin guardar", "Unsaved changes")}
        description={tr("Puedes seguir editando este borrador o descartarlo.", "You can keep editing this draft or discard it.")}
        cancelLabel={tr("Seguir editando", "Keep editing")}
        confirmLabel={tr("Descartar cambios", "Discard changes")}
        zIndexClassName="z-[60]"
        onCancel={() => setConfirming(false)}
        onConfirm={() => {
          discard.current?.();
          report(null);
          setConfirming(false);
          closeRef.current();
        }}
      />
    </DraftGuardContext.Provider>
  );
}
