import { useTr } from "../../../lib/i18n";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Copy, FilePlus2, FolderSearch, Pencil, Trash2, type LucideIcon } from "lucide-react";

import type { ProjectOrchestratorTreeEntry } from "../../../lib/types";

export interface ProjectTreeMenuTarget {
  entry: ProjectOrchestratorTreeEntry | null;
  x: number;
  y: number;
}

export function ProjectTreeContextMenu({
  target,
  busy,
  onClose,
  onCreateFile,
  onReveal,
  onRename,
  onDuplicate,
  onDelete,
}: {
  target: ProjectTreeMenuTarget | null;
  busy: boolean;
  onClose: () => void;
  onCreateFile: (entry: ProjectOrchestratorTreeEntry | null) => void;
  onReveal: (entry: ProjectOrchestratorTreeEntry | null) => void;
  onRename: (entry: ProjectOrchestratorTreeEntry) => void;
  onDuplicate: (entry: ProjectOrchestratorTreeEntry) => void;
  onDelete: (entry: ProjectOrchestratorTreeEntry) => void;
}) {
  const tr = useTr();
  const menuRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: 0, top: 0 });

  useLayoutEffect(() => {
    if (!target) return;
    const menu = menuRef.current;
    const width = menu?.offsetWidth ?? 236;
    const height = menu?.offsetHeight ?? 236;
    const margin = 8;
    setPosition({
      left: Math.max(margin, Math.min(target.x, window.innerWidth - width - margin)),
      top: Math.max(margin, Math.min(target.y, window.innerHeight - height - margin)),
    });
  }, [target]);

  useEffect(() => {
    if (!target) return;
    const close = () => onClose();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("pointerdown", close);
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose, target]);

  useEffect(() => {
    if (!target) return;
    requestAnimationFrame(() => {
      menuRef.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
    });
  }, [target]);

  if (!target) return null;
  const entry = target.entry;
  const isDirectory = entry?.kind === "directory";
  const label = entry?.name ?? "Raíz del proyecto";

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label={`Acciones para ${label}`}
      className="fixed z-[90] w-[236px] overflow-hidden rounded-md border border-line bg-bg-panel p-1.5 shadow-modal"
      style={position}
      onPointerDown={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.preventDefault()}
    >
      <div className="truncate border-b border-line px-2.5 py-2 text-[10px] font-semibold uppercase tracking-wider text-ink-muted" title={label}>
        {label}
      </div>
      {entry === null || isDirectory ? (
        <MenuAction
          icon={FilePlus2}
          label={tr("Nuevo archivo", "New file")}
          disabled={busy}
          onClick={() => onCreateFile(entry)}
        />
      ) : null}
      <MenuAction
        icon={FolderSearch}
        label={entry?.kind === "file" ? "Mostrar en explorador" : tr("Abrir en explorador", "Open in explorer")}
        disabled={busy}
        onClick={() => onReveal(entry)}
      />
      {entry ? (
        <>
          <MenuAction
            icon={Pencil}
            label={isDirectory ? "Renombrar carpeta" : "Renombrar archivo"}
            disabled={busy}
            onClick={() => onRename(entry)}
          />
          <MenuAction
            icon={Copy}
            label={isDirectory ? "Duplicar carpeta" : "Duplicar archivo"}
            disabled={busy}
            onClick={() => onDuplicate(entry)}
          />
          <div className="my-1 border-t border-line" />
          <MenuAction
            icon={Trash2}
            label={isDirectory ? tr("Eliminar carpeta", "Delete folder") : tr("Eliminar archivo", "Delete file")}
            disabled={busy}
            danger
            onClick={() => onDelete(entry)}
          />
        </>
      ) : null}
    </div>,
    document.body,
  );
}

function MenuAction({
  icon: Icon,
  label,
  danger = false,
  disabled,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  danger?: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      className={`flex h-9 w-full items-center gap-2.5 rounded px-2.5 text-left text-xs font-medium transition-colors disabled:cursor-wait disabled:opacity-50 ${danger ? "text-rose-400 hover:bg-rose-500/10" : "text-ink-secondary hover:bg-bg-hover hover:text-ink-primary"}`}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon className="h-4 w-4 shrink-0" />
      <span>{label}</span>
    </button>
  );
}
