import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { MoreHorizontal } from "lucide-react";
import { useTr } from "../../../../lib/i18n";

export function ResponsiveCanvasToolbar({ children, primary }: { children: ReactNode; primary: ReactNode }) {
  const tr = useTr();
  const ref = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState({ top: 0, right: 8 });
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const compact = width < 1060;
  useEffect(() => { setOpen(false); }, [compact]);
  useLayoutEffect(() => {
    if (!open) return;
    const update = () => {
      const bounds = button.current?.getBoundingClientRect();
      if (bounds) setPosition({ top: bounds.bottom + 6, right: Math.max(8, window.innerWidth - bounds.right) });
    };
    update();
    panel.current?.querySelector<HTMLButtonElement>("button:not([disabled])")?.focus();
    const outside = (event: PointerEvent) => {
      if (!panel.current?.contains(event.target as Node) && !button.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") { setOpen(false); button.current?.focus(); } };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [open]);
  return <div ref={ref} className="canvas-responsive-commands min-w-0 flex-1" data-testid="canvas-responsive-commands">
    {compact ? <div className={`flex h-10 items-center justify-end gap-1 ${width < 300 ? "canvas-primary-icons" : ""}`}>
      {primary}
      <button ref={button} type="button" className="command-btn command-btn-icon" aria-label={tr("Más acciones del editor", "More editor actions")}
        title={tr("Más acciones", "More actions")} aria-expanded={open} onClick={() => setOpen(!open)}><MoreHorizontal className="h-4 w-4" /></button>
    </div> : children}
    {compact && open && createPortal(<div ref={panel} className="canvas-actions-popover" style={position}
      role="dialog" aria-label={tr("Acciones del editor", "Editor actions")}
      onClick={(event) => {
        const action = (event.target as HTMLElement).closest("button:not([disabled])");
        if (action && action.getAttribute("aria-haspopup") !== "menu") setOpen(false);
      }}>
      {children}
    </div>, document.body)}
  </div>;
}
