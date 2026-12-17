import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useStoreApi, type Edge, type Node } from "@xyflow/react";
import { Box, Search, SquarePlus, type LucideIcon } from "lucide-react";

import { useLanguage, useTr } from "../../../../lib/i18n";
import { NODE_META, type PaletteNodeDefinition } from "../nodeTypes";
import { canQuickConnectNewNode, quickConnectContext, quickConnectExistingNodes, type QuickConnectChoice, type QuickConnectPort } from "../quickConnect";
import type { SfNodeData } from "../flowEditorTypes";

const CONNECTABLE_HANDLE = ".dagflow-handle.react-flow__handle.connectable[data-nodeid]";

type QuickConnectOptions = {
  palette: readonly PaletteNodeDefinition[];
  insideSuperNode: boolean;
  onChoose: (port: QuickConnectPort, choice: QuickConnectChoice) => boolean;
};

type QuickConnectAnchor = { element: HTMLElement; port: QuickConnectPort; x: number; y: number };
type QuickConnectItem = { label: string; searchText: string; icon: LucideIcon; color?: string; choice: QuickConnectChoice };

function searchable(value: string) {
  return value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replaceAll("_", " ");
}

export function CanvasQuickConnect({ surfaceRef, nodes, edges, palette, insideSuperNode, onChoose }: QuickConnectOptions & {
  surfaceRef: RefObject<HTMLDivElement>;
  nodes: Node[];
  edges: Edge[];
}) {
  const tr = useTr();
  const { t } = useLanguage();
  const store = useStoreApi();
  const [anchor, setAnchor] = useState<QuickConnectAnchor | null>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const uiRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const hideTimer = useRef<number | undefined>(undefined);
  const cancelHide = useCallback(() => window.clearTimeout(hideTimer.current), []);
  const close = useCallback(() => {
    cancelHide();
    setOpen(false);
    setAnchor(null);
  }, [cancelHide]);
  const hideSoon = useCallback(() => {
    if (open) return;
    cancelHide();
    hideTimer.current = window.setTimeout(() => setAnchor(null), 170);
  }, [cancelHide, open]);

  useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface) return;
    const showForPort = (event: PointerEvent) => {
      if (open || event.pointerType === "touch" || event.buttons || store.getState().connection.inProgress) return;
      const element = event.target instanceof Element ? event.target.closest<HTMLElement>(CONNECTABLE_HANDLE) : null;
      const nodeId = element?.dataset.nodeid;
      if (!element || !nodeId) return;
      const port = {
        nodeId,
        handleId: element.dataset.handleid || null,
        direction: element.classList.contains("source") ? "source" : "target",
      } as const;
      const rect = element.getBoundingClientRect();
      const bounds = surface.getBoundingClientRect();
      const preferredX = port.direction === "source" ? rect.right + 14 : rect.left - 14;
      cancelHide();
      setAnchor({
        element,
        port,
        x: Math.max(bounds.left + 16, Math.min(bounds.right - 16, preferredX)),
        y: rect.top + rect.height / 2,
      });
    };
    const leavePort = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest(CONNECTABLE_HANDLE)
        && !(event.relatedTarget instanceof Element && uiRef.current?.contains(event.relatedTarget))) hideSoon();
    };
    const closeOnPointerDown = (event: PointerEvent) => {
      if (!(event.target instanceof Element && uiRef.current?.contains(event.target))) close();
    };
    const unsubscribe = store.subscribe((state, previous) => {
      if (state.transform !== previous.transform || state.connection.inProgress) close();
    });
    surface.addEventListener("pointerover", showForPort);
    surface.addEventListener("pointerout", leavePort);
    document.addEventListener("pointerdown", closeOnPointerDown, true);
    window.addEventListener("resize", close);
    return () => {
      surface.removeEventListener("pointerover", showForPort);
      surface.removeEventListener("pointerout", leavePort);
      document.removeEventListener("pointerdown", closeOnPointerDown, true);
      window.removeEventListener("resize", close);
      unsubscribe();
      cancelHide();
    };
  }, [cancelHide, close, hideSoon, open, store, surfaceRef]);

  useEffect(() => {
    if (open) searchRef.current?.focus({ preventScroll: true });
  }, [open]);

  const context = useMemo(() => anchor && quickConnectContext(anchor.port, nodes, edges), [anchor, edges, nodes]);
  const candidates = useMemo(() => {
    if (!open || !anchor || !context) return [];
    const created: QuickConnectItem[] = palette.flatMap((item) => {
      const label = t(item.labelKey);
      return canQuickConnectNewNode(item.type, context, nodes, insideSuperNode) ? [{
          label, searchText: searchable(`${label} ${item.type}`), icon: item.icon, color: item.color, choice: { kind: "new", type: item.type },
        }] : [];
    });
    const existing: QuickConnectItem[] = quickConnectExistingNodes(anchor.port, nodes, edges, insideSuperNode, context).map((node) => {
      const data = node.data as SfNodeData;
      const meta = NODE_META[data.type];
      return {
        label: data.label, searchText: searchable(`${data.label} ${data.type}`), icon: meta?.icon ?? Box, color: meta?.color, choice: { kind: "existing", nodeId: node.id },
      };
    });
    return [
      { id: "new", title: tr("Crear nodo", "Create node"), items: created, limit: 8 },
      { id: "existing", title: tr("Usar nodo existente", "Use existing node"), items: existing, limit: 6 },
    ];
  }, [anchor, context, edges, insideSuperNode, nodes, open, palette, t, tr]);

  if (!anchor || !context || !anchor.element.isConnected) return null;
  const needle = searchable(query.trim());
  const groups = candidates.map((group) => ({
    ...group, items: needle ? group.items.filter((item) => item.searchText.includes(needle)) : group.items.slice(0, group.limit),
  })).filter((group) => group.items.length > 0);
  const items = groups.flatMap((group) => group.items);
  const title = context.insertion ? tr("Insertar nodo", "Insert node") : tr("Conectar nodo", "Connect node");
  const triggerLabel = anchor.port.direction === "source"
    ? tr("Conectar desde la salida", "Connect from output")
    : tr("Conectar a la entrada", "Connect to input");
  const choose = (choice: QuickConnectChoice) => {
    if (onChoose(anchor.port, choice)) close();
  };
  const width = Math.min(288, window.innerWidth - 24);
  const left = Math.max(12, Math.min(window.innerWidth - width - 12,
    anchor.port.direction === "source" ? anchor.x - 12 : anchor.x - width + 12));
  const openAbove = anchor.y > window.innerHeight - 332;
  let firstIndex = 0;

  return createPortal(
    <div ref={uiRef} onPointerEnter={cancelHide} onPointerLeave={hideSoon}>
      <button
        type="button"
        className="nodrag nopan fixed z-[65] grid h-6 w-6 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-md border border-brand-500/45 bg-bg-panel text-brand-600 shadow-card hover:bg-bg-hover dark:text-brand-300"
        aria-label={triggerLabel}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={triggerLabel}
        style={{ left: anchor.x, top: anchor.y }}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          cancelHide();
          setQuery("");
          setActiveIndex(0);
          setOpen(true);
        }}
      >
        <SquarePlus className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
      {open && (
        <div
          role="dialog"
          aria-label={title}
          className="nodrag nopan nowheel fixed z-[66] overflow-hidden rounded-xl border border-line bg-bg-panel shadow-modal"
          style={{ left, width, ...(openAbove ? { bottom: window.innerHeight - anchor.y + 18 } : { top: anchor.y + 18 }) }}
          onPointerDown={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.stopPropagation();
              close();
            } else if (event.target === searchRef.current && items.length) {
              if (event.key === "Enter") {
                event.preventDefault();
                choose(items[Math.min(activeIndex, items.length - 1)].choice);
              } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                const direction = event.key === "ArrowDown" ? 1 : -1;
                const next = (activeIndex + direction + items.length) % items.length;
                setActiveIndex(next);
                uiRef.current?.querySelector(`[data-quick-option="${next}"]`)?.scrollIntoView({ block: "nearest" });
              }
            }
          }}
        >
          <div className="border-b border-line px-2.5 py-2">
            <label className="flex h-8 items-center gap-2 rounded-md bg-bg-input px-2 text-ink-muted">
              <Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <input
                ref={searchRef}
                className="min-w-0 flex-1 bg-transparent text-xs text-ink-primary outline-none"
                placeholder={tr("Buscar nodo…", "Search nodes…")}
                aria-label={tr("Buscar nodo para conectar", "Find a node to connect")}
                value={query}
                onChange={(event) => { setQuery(event.target.value); setActiveIndex(0); }}
              />
            </label>
          </div>
          <div className="max-h-64 overflow-y-auto overscroll-contain p-1.5">
            {groups.length === 0 && (
              <p className="px-2 py-3 text-xs text-ink-muted">{tr("No hay nodos compatibles con esta búsqueda.", "No compatible nodes match this search.")}</p>
            )}
            {groups.map(({ id, title: groupTitle, items: groupItems }) => {
              const offset = firstIndex;
              firstIndex += groupItems.length;
              return (
                <section aria-label={groupTitle} key={id}>
                  <p className="px-2 pb-1 pt-2 text-[10px] font-semibold text-ink-muted">{groupTitle}</p>
                  {groupItems.map(({ label, icon: Icon, color, choice }, index) => {
                    const itemIndex = offset + index;
                    return (
                      <button
                        key={choice.kind === "new" ? choice.type : choice.nodeId}
                        type="button"
                        data-quick-option={itemIndex}
                        className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-ink-primary hover:bg-bg-hover ${activeIndex === itemIndex ? "bg-bg-hover" : ""}`}
                        onClick={() => choose(choice)}
                      >
                        <Icon className="h-3.5 w-3.5 shrink-0" style={{ color }} aria-hidden="true" />
                        <span className="truncate">{label}</span>
                      </button>
                    );
                  })}
                </section>
              );
            })}
          </div>
        </div>
      )}
    </div>,
    anchor.element.ownerDocument.body,
  );
}

export type { QuickConnectOptions };
