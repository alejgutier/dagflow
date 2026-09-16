import { LayoutGrid, List } from "lucide-react";

export type ViewMode = "cards" | "list";

export function ViewModeToggle({
  value,
  onChange,
  cardsLabel = "Tarjetas",
  listLabel = "Lista",
}: {
  value: ViewMode;
  onChange: (value: ViewMode) => void;
  cardsLabel?: string;
  listLabel?: string;
}) {
  return (
    <div className="inline-flex rounded-lg border border-line bg-bg-panel p-1" role="group">
      <button
        type="button"
        aria-pressed={value === "cards"}
        aria-label={cardsLabel}
        className={
          "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-semibold transition-colors " +
          (value === "cards"
            ? "bg-brand-500 text-white shadow-sm"
            : "text-ink-secondary hover:bg-bg-hover hover:text-ink-primary")
        }
        onClick={() => onChange("cards")}
      >
        <LayoutGrid className="h-4 w-4" />
        {cardsLabel}
      </button>
      <button
        type="button"
        aria-pressed={value === "list"}
        aria-label={listLabel}
        className={
          "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-semibold transition-colors " +
          (value === "list"
            ? "bg-brand-500 text-white shadow-sm"
            : "text-ink-secondary hover:bg-bg-hover hover:text-ink-primary")
        }
        onClick={() => onChange("list")}
      >
        <List className="h-4 w-4" />
        {listLabel}
      </button>
    </div>
  );
}
