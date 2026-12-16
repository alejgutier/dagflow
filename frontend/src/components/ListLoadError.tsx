import { useTr } from "../lib/i18n";

export function ListLoadError({ message, onRetry, retrying = false }: {
  message: string;
  onRetry: () => void;
  retrying?: boolean;
}) {
  const tr = useTr();
  return (
    <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rose-500/30 bg-rose-500/5 px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
      <p>{message}</p>
      <button className="btn-secondary" type="button" onClick={onRetry} disabled={retrying}>
        {retrying ? tr("Cargando…", "Loading…") : tr("Reintentar", "Retry")}
      </button>
    </div>
  );
}
