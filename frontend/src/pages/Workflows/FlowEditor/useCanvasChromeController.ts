import { useCallback, useEffect, useState } from "react";

const EDGE_LABELS_STORAGE_KEY = "dagflow.canvasEdgeLabels";

function readEdgeLabelsPreference() {
  try {
    return window.localStorage.getItem(EDGE_LABELS_STORAGE_KEY) !== "0";
  } catch {
    return true;
  }
}

interface UseCanvasChromeControllerParams {
  controlledResourceManagerOpen?: boolean;
  defaultPaletteGroupId: string;
  onResourceManagerOpenChange?: (open: boolean) => void;
  persistedMiniMapVisible?: boolean;
  workflowId: number;
}

export function useCanvasChromeController({
  controlledResourceManagerOpen,
  defaultPaletteGroupId,
  onResourceManagerOpenChange,
  persistedMiniMapVisible,
  workflowId,
}: UseCanvasChromeControllerParams) {
  const [localResourceManagerOpen, setLocalResourceManagerOpen] = useState(false);
  const [sensorMenuOpen, setSensorMenuOpen] = useState(false);
  const [isCanvasFullscreen, setIsCanvasFullscreen] = useState(false);
  const [showMiniMap, setShowMiniMap] = useState(true);
  const [showEdgeLabels, setShowEdgeLabels] = useState(readEdgeLabelsPreference);
  const [paletteSearch, setPaletteSearch] = useState("");
  const [paletteCollapsed, setPaletteCollapsed] = useState(false);
  const [activePaletteGroupId, setActivePaletteGroupId] = useState(defaultPaletteGroupId);
  const sensorNoticeStorageKey = `dagflow.canvasSensorNoticeCollapsed.${workflowId}`;
  const legacySensorPauseNoticeStorageKey = `dagflow.canvasSensorPauseNoticeCollapsed.${workflowId}`;
  const [sensorNoticeCollapsed, setSensorNoticeCollapsed] = useState(() => {
    try {
      return (
        window.localStorage.getItem(sensorNoticeStorageKey) === "1"
        || window.localStorage.getItem(legacySensorPauseNoticeStorageKey) === "1"
      );
    } catch {
      return false;
    }
  });

  const resourceManagerOpen = controlledResourceManagerOpen ?? localResourceManagerOpen;
  const setResourceManagerOpen = useCallback(
    (open: boolean) => {
      if (controlledResourceManagerOpen === undefined) setLocalResourceManagerOpen(open);
      onResourceManagerOpenChange?.(open);
    },
    [controlledResourceManagerOpen, onResourceManagerOpenChange],
  );

  useEffect(() => {
    try {
      setSensorNoticeCollapsed(
        window.localStorage.getItem(sensorNoticeStorageKey) === "1"
        || window.localStorage.getItem(legacySensorPauseNoticeStorageKey) === "1",
      );
    } catch {
      setSensorNoticeCollapsed(false);
    }
  }, [legacySensorPauseNoticeStorageKey, sensorNoticeStorageKey]);

  const setSensorNoticeCollapsedPersisted = useCallback((collapsed: boolean) => {
    setSensorNoticeCollapsed(collapsed);
    try {
      if (collapsed) {
        window.localStorage.setItem(sensorNoticeStorageKey, "1");
      } else {
        window.localStorage.removeItem(sensorNoticeStorageKey);
      }
      window.localStorage.removeItem(legacySensorPauseNoticeStorageKey);
    } catch {
      // Local storage is optional; the UI state still works in memory.
    }
  }, [legacySensorPauseNoticeStorageKey, sensorNoticeStorageKey]);

  useEffect(() => {
    if (persistedMiniMapVisible === undefined) return;
    setShowMiniMap(persistedMiniMapVisible);
  }, [persistedMiniMapVisible]);

  const setShowEdgeLabelsPersisted = useCallback((visible: boolean | ((current: boolean) => boolean)) => {
    setShowEdgeLabels((current) => {
      const next = typeof visible === "function" ? visible(current) : visible;
      try {
        window.localStorage.setItem(EDGE_LABELS_STORAGE_KEY, next ? "1" : "0");
      } catch {
        // Local storage is optional; the preference still works for this session.
      }
      return next;
    });
  }, []);

  useEffect(() => {
    document.documentElement.dataset.density = "compact";
    return () => {
      delete document.documentElement.dataset.density;
    };
  }, []);

  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent("dagflow:focus-mode", { detail: { active: isCanvasFullscreen } }),
    );
    return () => {
      window.dispatchEvent(
        new CustomEvent("dagflow:focus-mode", { detail: { active: false } }),
      );
    };
  }, [isCanvasFullscreen]);

  useEffect(() => {
    if (!isCanvasFullscreen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsCanvasFullscreen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [isCanvasFullscreen]);

  return {
    activePaletteGroupId,
    immersiveMode: isCanvasFullscreen,
    isCanvasFullscreen,
    paletteCollapsed,
    paletteSearch,
    resourceManagerOpen,
    sensorMenuOpen,
    sensorNoticeCollapsed,
    setActivePaletteGroupId,
    setIsCanvasFullscreen,
    setPaletteCollapsed,
    setPaletteSearch,
    setResourceManagerOpen,
    setSensorMenuOpen,
    setSensorNoticeCollapsedPersisted,
    setShowMiniMap,
    setShowEdgeLabelsPersisted,
    showEdgeLabels,
    showMiniMap,
  };
}
