import { T, useTr } from "../../../../lib/i18n";
import { useEffect, useMemo, useRef, type Dispatch, type SetStateAction } from "react";
import { Boxes, CircleHelp, GripVertical, PanelLeftClose, PanelLeftOpen, Plus, Search, X } from "lucide-react";

import type { MessageKey } from "../../../../lib/i18n";
import type { Theme } from "../../../../lib/theme";
import {
  NODE_META,
  type PaletteGroupDefinition,
  type PaletteNodeDefinition,
} from "../nodeTypes";

interface CanvasPaletteProps {
  groups: PaletteGroupDefinition[];
  collapsed: boolean;
  search: string;
  activeGroupId: string;
  visibleGroups: PaletteGroupDefinition[];
  groupHelp: Record<string, string>;
  theme: Theme;
  t: (key: MessageKey) => string;
  onCollapsedChange: Dispatch<SetStateAction<boolean>>;
  onSearchChange: (value: string) => void;
  onActiveGroupChange: (groupId: string) => void;
  onNodeAdd: (type: PaletteNodeDefinition["type"]) => void;
  onNodeDragStart: (type: PaletteNodeDefinition["type"]) => void;
  onNodeDragEnd: (event: React.DragEvent) => void;
}

export function CanvasPalette({
  groups,
  collapsed,
  search,
  activeGroupId,
  visibleGroups,
  groupHelp,
  theme,
  t,
  onCollapsedChange,
  onSearchChange,
  onActiveGroupChange,
  onNodeAdd,
  onNodeDragStart,
  onNodeDragEnd,
}: CanvasPaletteProps) {
  const tr = useTr();
  return (
    <>
      <div
        className={
          "canvas-palette orchestration-rail flex shrink-0 flex-col border-r border-line transition-[width] duration-200 " +
          (collapsed ? "overflow-visible " : "overflow-hidden ") +
          (collapsed ? "canvas-palette-collapsed p-1.5" : "canvas-palette-expanded p-3")
        }
      >
        {collapsed ? (
          <CollapsedPalette
            groups={groups}
            activeGroupId={activeGroupId}
            theme={theme}
            t={t}
            onCollapsedChange={onCollapsedChange}
            onActiveGroupChange={onActiveGroupChange}
          />
        ) : (
          <ExpandedPalette
            groups={groups}
            search={search}
            activeGroupId={activeGroupId}
            visibleGroups={visibleGroups}
            groupHelp={groupHelp}
            theme={theme}
            t={t}
            onSearchChange={onSearchChange}
            onActiveGroupChange={onActiveGroupChange}
            onNodeAdd={onNodeAdd}
            onNodeDragStart={onNodeDragStart}
            onNodeDragEnd={onNodeDragEnd}
          />
        )}
      </div>
      <button
        type="button"
        className={
          "canvas-palette-toggle absolute top-1/2 z-20 flex h-20 w-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-line bg-bg-panel/90 text-ink-muted shadow-card backdrop-blur transition-all hover:border-brand-500/45 hover:bg-bg-hover hover:text-ink-primary " +
          (collapsed ? "is-collapsed" : "is-expanded")
        }
        onClick={() => onCollapsedChange((value) => !value)}
        title={collapsed ? tr("Mostrar biblioteca de nodos", "Show node library") : tr("Ocultar biblioteca de nodos", "Hide node library")}
        aria-label={collapsed ? tr("Mostrar biblioteca de nodos", "Show node library") : tr("Ocultar biblioteca de nodos", "Hide node library")}
      >
        {collapsed ? <PanelLeftOpen className="h-3.5 w-3.5" /> : <PanelLeftClose className="h-3.5 w-3.5" />}
      </button>
    </>
  );
}

function CollapsedPalette({
  groups,
  activeGroupId,
  theme,
  t,
  onCollapsedChange,
  onActiveGroupChange,
}: Pick<CanvasPaletteProps, "groups" | "activeGroupId" | "theme" | "t" | "onCollapsedChange" | "onActiveGroupChange">) {
  const tr = useTr();
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center gap-2">
      <button
        type="button"
        className="flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-bg-input text-ink-muted transition hover:border-brand-500/45 hover:text-ink-primary"
        onClick={() => onCollapsedChange(false)}
        title={tr("Abrir biblioteca de nodos", "Open node library")}
        aria-label={tr("Abrir biblioteca de nodos", "Open node library")}
      >
        <Search className="h-3.5 w-3.5" />
      </button>
      <div className="h-px w-full bg-line" />
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-visible py-1">
        {groups.map((group) => {
          const representative = group.items[0];
          const Icon = representative?.icon ?? Boxes;
          const accent = representative
            ? theme === "dark"
              ? NODE_META[representative.type]?.darkColor ?? representative.color
              : representative.color
            : "#64748b";
          const active = group.id === activeGroupId;
          const label = t(group.labelKey);
          return (
            <button
              key={group.id}
              type="button"
              role="button"
              aria-label={label}
              title={tr(`${label} · ${group.items.length} nodos`, `${label} ${group.items.length} nodes`)}
              onClick={() => {
                onActiveGroupChange(group.id);
                onCollapsedChange(false);
              }}
              className={
                "group relative flex h-8 w-8 items-center justify-center rounded-lg border bg-bg-input transition-all hover:-translate-y-0.5 " +
                (active ? "border-brand-400/60 shadow-sm" : "border-line")
              }
              style={{ color: accent, borderColor: active || theme === "dark" ? `${accent}55` : undefined }}
            >
              <Icon className="h-3.5 w-3.5" />
              <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full border border-line bg-bg-panel px-1 font-mono text-[9px] font-bold text-ink-muted">
                {group.items.length}
              </span>
              <span className="pointer-events-none absolute left-[calc(100%+8px)] top-1/2 z-30 -translate-y-1/2 whitespace-nowrap rounded-lg border border-line bg-bg-panel px-2 py-1 text-[11px] font-semibold text-ink-primary opacity-0 shadow-card transition-opacity group-hover:opacity-100">
                {label}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function ExpandedPalette({
  groups,
  search,
  activeGroupId,
  visibleGroups,
  groupHelp,
  theme,
  t,
  onSearchChange,
  onActiveGroupChange,
  onNodeAdd,
  onNodeDragStart,
  onNodeDragEnd,
}: Pick<
  CanvasPaletteProps,
  "groups" | "search" | "activeGroupId" | "visibleGroups" | "groupHelp" | "theme" | "t" | "onSearchChange" | "onActiveGroupChange" | "onNodeAdd" | "onNodeDragStart" | "onNodeDragEnd"
>) {
  const tr = useTr();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const visibleNodeCount = useMemo(
    () => visibleGroups.reduce((total, group) => total + group.items.length, 0),
    [visibleGroups],
  );

  useEffect(() => {
    const focusSearch = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target?.tagName ?? "")) return;
      event.preventDefault();
      searchInputRef.current?.focus();
    };
    window.addEventListener("keydown", focusSearch);
    return () => window.removeEventListener("keydown", focusSearch);
  }, []);

  return (
    <>
      <div className="palette-header mb-2.5 flex items-center justify-between gap-2 px-0.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-line bg-bg-input text-ink-secondary">
            <Boxes className="h-3.5 w-3.5" />
          </span>
          <div className="truncate text-sm font-bold text-ink-primary">{t("flow.paletteTitle")}</div>
        </div>
        <span className="whitespace-nowrap rounded-full border border-line bg-bg-input px-2 py-0.5 text-[10px] font-bold text-ink-muted">
          {groups.reduce((count, group) => count + group.items.length, 0)} <T es={"nodos"} en={"nodes"} />
        </span>
      </div>
      <div className="palette-header mb-2.5 grid grid-cols-2 gap-1.5">
        {groups.map((group) => {
          const active = group.id === activeGroupId && !search.trim();
          const representative = group.items[0];
          const accent = representative
            ? theme === "dark"
              ? NODE_META[representative.type]?.darkColor ?? representative.color
              : representative.color
            : "#64748b";
          return (
            <button
              key={group.id}
              type="button"
              className={
                "palette-group-button group flex min-w-0 items-center gap-1.5 rounded-lg border px-2 py-1.5 text-left transition-all " +
                (active
                  ? "bg-bg-hover text-ink-primary shadow-sm"
                  : "border-line bg-bg-input/55 text-ink-secondary hover:bg-bg-hover hover:text-ink-primary")
              }
              style={{
                borderColor: active ? `${accent}88` : undefined,
                boxShadow: active ? `inset 2px 0 0 ${accent}` : undefined,
              }}
              title={tr(`${t(group.labelKey)} · ${group.items.length} nodos`, `${t(group.labelKey)} ${group.items.length} nodes`)}
              onClick={() => {
                onActiveGroupChange(group.id);
                onSearchChange("");
              }}
            >
              <span
                className="h-4 w-0.5 shrink-0 rounded-full"
                style={{ background: accent, boxShadow: theme === "dark" ? `0 0 10px -2px ${accent}` : undefined }}
              />
              <span className="min-w-0 flex-1 whitespace-nowrap text-[10px] font-bold">{t(group.labelKey)}</span>
            </button>
          );
        })}
      </div>
      <div className="palette-header relative mb-2.5">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted" />
        <input
          ref={searchInputRef}
          value={search}
          onChange={(event) => onSearchChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape" && search) {
              event.preventDefault();
              onSearchChange("");
            }
          }}
          className="input h-8 pl-8 pr-14 text-xs"
          placeholder={tr("Buscar nodos...", "Search nodes...")}
          aria-label={tr("Buscar nodos", "Find nodes")}
        />
        {search ? (
          <button
            type="button"
            className="absolute right-2 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-md text-ink-muted transition hover:bg-bg-hover hover:text-ink-primary"
            onClick={() => {
              onSearchChange("");
              searchInputRef.current?.focus();
            }}
            title={tr("Limpiar búsqueda", "Clear search")}
            aria-label={tr("Limpiar búsqueda", "Clear search")}
          >
            <X className="h-3 w-3" />
          </button>
        ) : (
          <kbd className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 rounded border border-line bg-bg-panel px-1.5 py-0.5 font-mono text-[9px] font-semibold text-ink-muted">
            /
          </kbd>
        )}
      </div>
      <div className="mb-2 flex items-center justify-between gap-2 px-0.5 text-[9px] font-semibold text-ink-muted">
        <span>{search ? `${visibleNodeCount} resultado${visibleNodeCount === 1 ? "" : "s"}` : tr("Arrastra o pulsa + para añadir", "Drag or tap + to add")}</span>
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
        {visibleGroups.length === 0 && (
          <div className="rounded-xl border border-dashed border-line bg-bg-input/55 px-3 py-6 text-center text-xs text-ink-muted">
            <T es={"Sin resultados"} en={"No results"} />
          </div>
        )}
        {visibleGroups.map((group) => (
          <section key={group.id} className="space-y-1.5">
            <div className="flex items-center gap-1.5 px-0.5">
              <span className="truncate text-[10px] font-bold uppercase tracking-[0.14em] text-ink-secondary">
                {t(group.labelKey)}
              </span>
              <button
                type="button"
                className="flex h-5 w-5 items-center justify-center rounded-md text-ink-muted transition hover:bg-bg-hover hover:text-ink-primary"
                title={groupHelp[group.id] ?? tr("Arrastra al lienzo para crear un nodo.", "Drag onto the canvas to create a node.")}
                aria-label={tr(`Información de ${t(group.labelKey)}`, `${t(group.labelKey)} information`)}
              >
                <CircleHelp className="h-3 w-3" />
              </button>
              <span className="h-px min-w-3 flex-1 bg-line" />
              <span className="font-mono text-[9px] font-semibold text-ink-muted">{group.items.length}</span>
            </div>
            <div className="grid grid-cols-1 gap-1.5">
              {group.items.map(({ type, labelKey, icon: Icon, color }) => {
                const accent = theme === "dark" ? NODE_META[type]?.darkColor ?? color : color;
                return (
                  <div
                    key={type}
                    draggable
                    onDragStart={(event) => {
                      event.dataTransfer.setData("application/dagflow-type", type);
                      event.dataTransfer.effectAllowed = "move";
                      onNodeDragStart(type);
                    }}
                    onDragEnd={onNodeDragEnd}
                    className="node-library-card"
                    title={tr(`${t(labelKey)} · arrastra al lienzo, suelta sobre una conexión para insertar o pulsa + para añadir`, `${t(labelKey)} · drag to the canvas, drop on a connection to insert, or press + to add`)}
                    style={{
                      ["--node-color" as any]: accent,
                      borderColor: theme === "dark" ? `${accent}33` : undefined,
                      boxShadow: theme === "dark" ? `0 10px 24px -22px ${accent}` : undefined,
                    }}
                  >
                    <span
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md"
                      style={{
                        background: `${accent}${theme === "dark" ? "2e" : "1f"}`,
                        color: accent,
                        boxShadow: theme === "dark" ? `0 0 16px -9px ${accent}` : undefined,
                      }}
                    >
                      <Icon className="h-3.5 w-3.5" />
                    </span>
                    <span className="node-library-name min-w-0 flex-1 truncate">{t(labelKey)}</span>
                    <button
                      type="button"
                      draggable={false}
                      className="node-library-add"
                      onMouseDown={(event) => event.stopPropagation()}
                      onClick={(event) => {
                        event.stopPropagation();
                        onNodeAdd(type);
                      }}
                      title={tr(`Añadir ${t(labelKey)} al centro del canvas`, `Add ${t(labelKey)} to the center of the canvas`)}
                      aria-label={tr(`Añadir ${t(labelKey)} al canvas`, `Add ${t(labelKey)} to the canvas`)}
                    >
                      <Plus className="h-3 w-3" />
                    </button>
                    <GripVertical className="node-library-grip h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </>
  );
}
