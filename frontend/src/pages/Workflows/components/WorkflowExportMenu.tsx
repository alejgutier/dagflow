import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Boxes, ChevronDown, Download, GitBranch } from "lucide-react";

import type { Workflow } from "../../../lib/types";

interface WorkflowExportMenuProps {
  workflow: Workflow;
  open: boolean;
  compact?: boolean;
  placement?: "card" | "list";
  menuRef?: RefObject<HTMLDivElement>;
  exportJsonPending: boolean;
  exportProjectPending: boolean;
  publishAzurePending: boolean;
  onToggle: () => void;
  onExportJson: () => void;
  onExportProject: () => void;
  onPublishAzure: () => void;
  tr: (es: string, en: string) => string;
}

export function WorkflowExportMenu({
  workflow,
  open,
  compact = false,
  placement = "card",
  menuRef,
  exportJsonPending,
  exportProjectPending,
  publishAzurePending,
  onToggle,
  onExportJson,
  onExportProject,
  onPublishAzure,
  tr,
}: WorkflowExportMenuProps) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuWidth = placement === "card" ? 256 : 288;
  const [menuPosition, setMenuPosition] = useState({ top: 0, left: 0, ready: false });

  useLayoutEffect(() => {
    if (!open) return undefined;
    const positionMenu = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const viewportPadding = 12;
      const estimatedHeight = workflow.can_edit ? 190 : 132;
      const roomAbove = rect.top - viewportPadding;
      const top = roomAbove >= estimatedHeight
        ? rect.top - estimatedHeight - 8
        : Math.min(rect.bottom + 8, window.innerHeight - estimatedHeight - viewportPadding);
      const preferredLeft = placement === "card" ? rect.left : rect.right - menuWidth;
      const left = Math.max(
        viewportPadding,
        Math.min(preferredLeft, window.innerWidth - menuWidth - viewportPadding),
      );
      setMenuPosition({ top: Math.max(viewportPadding, top), left, ready: true });
    };
    positionMenu();
    window.addEventListener("resize", positionMenu);
    window.addEventListener("scroll", positionMenu, true);
    return () => {
      window.removeEventListener("resize", positionMenu);
      window.removeEventListener("scroll", positionMenu, true);
    };
  }, [menuWidth, open, placement, workflow.can_edit]);

  const menu = open && typeof document !== "undefined"
    ? createPortal(
        <div
          className="fixed z-[120] max-h-[min(22rem,calc(100vh-1.5rem))] overflow-y-auto rounded-xl border border-line bg-bg-panel p-1.5 text-left shadow-modal"
          style={{
            top: menuPosition.top,
            left: menuPosition.left,
            width: menuWidth,
            visibility: menuPosition.ready ? "visible" : "hidden",
          }}
          role="menu"
          onPointerDown={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            className="flex w-full items-start gap-3 rounded-lg px-3 py-2 text-left transition hover:bg-bg-base disabled:cursor-not-allowed disabled:opacity-60"
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              onExportJson();
            }}
            disabled={exportJsonPending}
            role="menuitem"
          >
            <Download className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" />
            <span className="min-w-0">
              <span className="block text-sm font-bold text-ink-primary">JSON</span>
              <span className="block text-xs leading-5 text-ink-muted">
                {tr("Flujo, historial y configuración de Azure DevOps.", "Workflow, history and Azure DevOps configuration.")}
              </span>
            </span>
          </button>
          <button
            type="button"
            className="flex w-full items-start gap-3 rounded-lg px-3 py-2 text-left transition hover:bg-bg-base disabled:cursor-not-allowed disabled:opacity-60"
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              onExportProject();
            }}
            disabled={exportProjectPending}
            role="menuitem"
          >
            <Boxes className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" />
            <span className="min-w-0">
              <span className="block text-sm font-bold text-ink-primary">
                {tr("Proyecto Dagflow ZIP", "Dagflow Project ZIP")}
              </span>
              <span className="block text-xs leading-5 text-ink-muted">
                {tr("Flujo y archivos de proyectos locales.", "Workflow and local project files.")}
              </span>
            </span>
          </button>
          {workflow.can_edit ? (
            <button
              type="button"
              className="flex w-full items-start gap-3 rounded-lg px-3 py-2 text-left transition hover:bg-bg-base disabled:cursor-not-allowed disabled:opacity-60"
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                onPublishAzure();
              }}
              disabled={publishAzurePending}
              role="menuitem"
            >
              <GitBranch className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" />
              <span className="min-w-0">
                <span className="block text-sm font-bold text-ink-primary">Azure DevOps</span>
                <span className="block text-xs leading-5 text-ink-muted">
                  {tr("Publica, sincroniza o revisa diff contra repo.", "Publish, sync, or inspect diff against a repo.")}
                </span>
              </span>
            </button>
          ) : null}
        </div>,
        document.body,
      )
    : null;

  return (
    <div className="relative" ref={open ? menuRef : undefined}>
      <button
        ref={triggerRef}
        type="button"
        className="btn-ghost"
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          onToggle();
        }}
        title={tr("Exportar flujo", "Export workflow")}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <Download className="h-4 w-4" />
        {!compact && <span>{tr("Exportar", "Export")}</span>}
        <ChevronDown className="h-3.5 w-3.5" />
      </button>
      {menu}
    </div>
  );
}
