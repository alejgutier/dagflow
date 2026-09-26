import { useEffect, useLayoutEffect, useMemo, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";

import {
  collectVariableReferences,
  isLoopVariableReference,
} from "../../../../lib/variables";
import type { NodeType } from "../../../../lib/types";
import {
  NODE_CONFIG_DRAWER_WIDTH_KEY,
  clampNodeConfigDrawerWidth,
  defaultNodeConfigDrawerWidth,
} from "./drawer";

export function useNodeConfigDrawerWidth(type: NodeType, open: boolean) {
  const defaultDrawerWidth = useMemo(() => defaultNodeConfigDrawerWidth(type), [type]);
  const [drawerWidth, setDrawerWidth] = useState(() =>
    clampNodeConfigDrawerWidth(defaultNodeConfigDrawerWidth(type), defaultNodeConfigDrawerWidth(type)),
  );

  useLayoutEffect(() => {
    if (!open) return;
    const stored = Number(window.localStorage.getItem(`${NODE_CONFIG_DRAWER_WIDTH_KEY}.${type}`));
    // The loop editor needs room for its four mode cards even if an older
    // narrow width was saved before it gained a dedicated default.
    const preferred = type === "loop_start" ? Math.max(stored || 0, defaultDrawerWidth) : (stored || defaultDrawerWidth);
    setDrawerWidth(clampNodeConfigDrawerWidth(preferred, defaultDrawerWidth));
  }, [defaultDrawerWidth, open, type]);

  useEffect(() => {
    if (!open) return;
    const onResize = () => setDrawerWidth((current) => clampNodeConfigDrawerWidth(current, defaultDrawerWidth));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [defaultDrawerWidth, open]);

  const startDrawerResize = (event: ReactPointerEvent<HTMLButtonElement>) => {
    event.preventDefault();
    const pointerId = event.pointerId;
    event.currentTarget.setPointerCapture(pointerId);
    const onPointerMove = (moveEvent: PointerEvent) => {
      const next = clampNodeConfigDrawerWidth(window.innerWidth - moveEvent.clientX, defaultDrawerWidth);
      setDrawerWidth(next);
      window.localStorage.setItem(`${NODE_CONFIG_DRAWER_WIDTH_KEY}.${type}`, String(Math.round(next)));
    };
    const stop = () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
    };
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", stop, { once: true });
    window.addEventListener("pointercancel", stop, { once: true });
  };

  return { drawerWidth, startDrawerResize };
}

export function useVariableReferenceHighlighter({
  activeVariableKeys,
  config,
  open,
  rootRef,
  variablesLoaded,
}: {
  activeVariableKeys: Set<string>;
  config: Record<string, unknown>;
  open: boolean;
  rootRef: RefObject<HTMLDivElement | null>;
  variablesLoaded: boolean;
}) {
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const updateField = (field: HTMLInputElement | HTMLTextAreaElement) => {
      const typeName = field instanceof HTMLInputElement ? (field.getAttribute("type") || "text").toLowerCase() : "textarea";
      if (["checkbox", "radio", "number", "range", "file", "password", "hidden"].includes(typeName)) {
        field.classList.remove("dagflow-variable-ref-field", "dagflow-variable-ref-field-loop", "dagflow-variable-ref-field-missing");
        return;
      }
      const refs = collectVariableReferences(field.value);
      const hasReferences = refs.length > 0;
      const hasLoopReference = refs.some(isLoopVariableReference);
      const globalRefs = refs.filter((key) => !isLoopVariableReference(key));
      const hasGlobalReference = globalRefs.length > 0;
      const hasMissingReference = variablesLoaded && globalRefs.some((key) => !activeVariableKeys.has(key));
      field.classList.toggle("dagflow-variable-ref-field", hasGlobalReference);
      field.classList.toggle("dagflow-variable-ref-field-loop", hasLoopReference);
      field.classList.toggle("dagflow-variable-ref-field-missing", hasReferences && hasMissingReference);
    };

    root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea").forEach(updateField);
    const onInput = (event: Event) => {
      const target = event.target;
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
        updateField(target);
      }
    };
    root.addEventListener("input", onInput, true);
    return () => root.removeEventListener("input", onInput, true);
  }, [activeVariableKeys, config, open, rootRef, variablesLoaded]);
}
