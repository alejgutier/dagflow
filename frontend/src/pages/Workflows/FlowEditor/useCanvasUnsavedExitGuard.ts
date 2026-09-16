import { useEffect } from "react";

interface CanvasUnsavedExitGuardArgs {
  dirty: boolean;
  readOnly: boolean;
  message: string;
  onPendingNavigation: (path: string) => void;
}

export function useCanvasUnsavedExitGuard({
  dirty,
  readOnly,
  message,
  onPendingNavigation,
}: CanvasUnsavedExitGuardArgs) {
  useEffect(() => {
    if (!dirty || readOnly) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = message;
      return message;
    };
    const clickGuard = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      const anchor = target?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!anchor) return;
      if (anchor.target === "_blank" || anchor.hasAttribute("download")) return;
      const href = anchor.getAttribute("href") ?? "";
      if (!href || href.startsWith("#") || href.startsWith("mailto:") || href.startsWith("tel:")) return;
      const url = new URL(href, window.location.href);
      if (url.origin !== window.location.origin) return;
      event.preventDefault();
      event.stopPropagation();
      onPendingNavigation(`${url.pathname}${url.search}${url.hash}`);
    };
    window.addEventListener("beforeunload", beforeUnload);
    document.addEventListener("click", clickGuard, true);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      document.removeEventListener("click", clickGuard, true);
    };
  }, [dirty, message, onPendingNavigation, readOnly]);
}
