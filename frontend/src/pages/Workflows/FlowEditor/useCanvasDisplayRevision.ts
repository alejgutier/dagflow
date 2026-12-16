import { useEffect, useState } from "react";

export function supportsCanvasDetailRendering(): boolean {
  return typeof navigator !== "undefined" && navigator.vendor === "Apple Computer, Inc."
    && typeof CSS !== "undefined" && CSS.supports("zoom", "2");
}

function displaySignature(): string {
  const { screen, devicePixelRatio } = window;
  return `${devicePixelRatio}:${screen.width}:${screen.height}:${screen.availWidth}:${screen.availHeight}`;
}

export function useCanvasDisplayRevision(enabled: boolean): number {
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let previous = displaySignature();
    let resolution: MediaQueryList;

    function checkDisplay() {
      if (document.visibilityState === "hidden") return;
      const current = displaySignature();
      if (current === previous) return;
      previous = current;
      setRevision(value => value + 1);
      resolution.removeEventListener("change", checkDisplay);
      watchResolution();
    }

    function watchResolution() {
      resolution = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
      resolution.addEventListener("change", checkDisplay);
    }

    watchResolution();
    window.addEventListener("resize", checkDisplay);
    window.addEventListener("focus", checkDisplay);
    document.addEventListener("visibilitychange", checkDisplay);
    // A window can move to a display with a different size but the same DPR.
    // Safari does not always dispatch a resize when that happens.
    const displayCheck = window.setInterval(checkDisplay, 1000);

    return () => {
      window.clearInterval(displayCheck);
      resolution.removeEventListener("change", checkDisplay);
      window.removeEventListener("resize", checkDisplay);
      window.removeEventListener("focus", checkDisplay);
      document.removeEventListener("visibilitychange", checkDisplay);
    };
  }, [enabled]);

  return revision;
}
