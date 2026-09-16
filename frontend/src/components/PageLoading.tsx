import { useTr } from "../lib/i18n";
import { CircuitBolt } from "./CircuitBolt";
import { Skeleton } from "./Skeleton";

type PageLoadingProps = {
  title?: string;
  description?: string;
  variant?: "page" | "panel" | "table";
};

export function PageLoading({
  title,
  description,
  variant = "page",
}: PageLoadingProps) {
  const tr = useTr();
  const compact = variant !== "page";
  const resolvedTitle = title ?? tr("Cargando Dagflow", "Loading Dagflow");
  const resolvedDescription = description ?? tr("Preparando la información de la sección...", "Preparing section information...");

  return (
    <div
      className={
        compact
          ? "rounded-2xl border border-line bg-bg-panel p-5 shadow-card"
          : "min-h-[min(620px,calc(100vh-120px))] rounded-2xl border border-line bg-bg-panel p-6 shadow-card"
      }
    >
      <div className={compact ? "flex items-center gap-4" : "flex min-h-[220px] flex-col items-center justify-center text-center"}>
        <div className="relative flex h-14 w-14 shrink-0 items-center justify-center">
          <div className="absolute inset-0 rounded-2xl bg-brand-500/10" />
          <div className="absolute inset-1 rounded-xl border border-brand-500/30 bg-bg-input/80" />
          <CircuitBolt className="relative h-10 w-10 animate-pulse text-[#b87535] dark:text-[#f0b16a]" tone="copper" />
        </div>
        <div className={compact ? "min-w-0 flex-1" : "mt-4 max-w-md"}>
          <div className="text-sm font-semibold text-ink-primary">{resolvedTitle}</div>
          <div className="mt-1 text-sm text-ink-secondary">{resolvedDescription}</div>
        </div>
      </div>

      <div className={compact ? "mt-5 space-y-3" : "mx-auto mt-8 max-w-4xl space-y-4"}>
        {variant === "table" ? (
          <>
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-4/5" />
          </>
        ) : (
          <>
            <div className="grid gap-3 md:grid-cols-3">
              <Skeleton className="h-24" />
              <Skeleton className="h-24" />
              <Skeleton className="h-24" />
            </div>
            <Skeleton className="h-56" />
          </>
        )}
      </div>
    </div>
  );
}
