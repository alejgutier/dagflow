import { useEffect, type RefObject } from "react";

export function useSuperNodeNameAutofocus(selectionCount: number, inputRef: RefObject<HTMLInputElement | null>) {
  useEffect(() => {
    if (selectionCount < 2) return;
    const timeout = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 0);
    return () => window.clearTimeout(timeout);
  }, [inputRef, selectionCount]);
}
