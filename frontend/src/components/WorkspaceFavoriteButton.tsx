import { Star } from "lucide-react";
import { useTr } from "../lib/i18n";

export function WorkspaceFavoriteButton({ title, selected, onToggle }: {
  title: string;
  selected: boolean;
  onToggle: () => void;
}) {
  const tr = useTr();
  const label = selected ? tr("Quitar de favoritos", "Remove from favorites") : tr("Agregar a favoritos", "Add to favorites");
  return (
    <button
      type="button"
      aria-label={`${label} · ${title}`}
      aria-pressed={selected}
      title={label}
      onClick={onToggle}
      className={`shrink-0 rounded-md p-2 transition-colors hover:bg-bg-hover ${selected ? "text-amber-600 dark:text-amber-400" : "text-ink-secondary"}`}
    >
      <Star aria-hidden="true" className={`h-4 w-4 ${selected ? "fill-current" : ""}`} />
    </button>
  );
}
