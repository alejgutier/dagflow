import { T } from "../../../../lib/i18n";
import type { EtlCacheInventory } from "../../../../lib/types";

interface CanvasResourceStatsProps {
  summary: EtlCacheInventory["summary"];
  nodeCount: number;
  legacyCacheFiles: number;
  legacyCacheLabel: string;
  selectedCacheBytesLabel: string;
  selectedCacheFileCount: number;
}

export function CanvasResourceStats({
  summary,
  nodeCount,
  legacyCacheFiles,
  legacyCacheLabel,
  selectedCacheBytesLabel,
  selectedCacheFileCount,
}: CanvasResourceStatsProps) {
  return (
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
      <div className="rounded-lg border border-line bg-bg-hover/30 px-3 py-2">
        <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted"><T es={"Total de caché"} en={"Total cache"} /></div>
        <div className="mt-1 text-lg font-bold text-ink-primary">{summary.total_label}</div>
        <div className="text-[11px] text-ink-muted">{summary.total_files} <T es={"archivo(s)"} en={"file(s)"} /></div>
      </div>
      <div className="rounded-lg border border-line bg-bg-hover/30 px-3 py-2">
        <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted"><T es={"Referenciado"} en={"Referenced"} /></div>
        <div className="mt-1 text-lg font-bold text-ink-primary">{summary.referenced_label}</div>
        <div className="text-[11px] text-ink-muted">{summary.referenced_files} <T es="con XCom" en="with XCom" /></div>
      </div>
      <div className="rounded-lg border border-line bg-bg-hover/30 px-3 py-2">
        <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted"><T es={"Nodos"} en={"Nodes"} /></div>
        <div className="mt-1 text-lg font-bold text-ink-primary">{nodeCount}</div>
        <div className="text-[11px] text-ink-muted"><T es={"en el canvas actual"} en={"on the current canvas"} /></div>
      </div>
      <div className={`rounded-lg border px-3 py-2 ${legacyCacheFiles > 0 ? "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100" : "border-line bg-bg-hover/30"}`}>
        <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted"><T es={"Legado"} en={"Legacy"} /></div>
        <div className="mt-1 text-lg font-bold text-ink-primary">{legacyCacheLabel}</div>
        <div className="text-[11px] text-ink-muted">{legacyCacheFiles} <T es={"instantánea(s)"} en={"snapshot(s)"} /></div>
      </div>
      <div className="rounded-lg border border-line bg-bg-hover/30 px-3 py-2">
        <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted"><T es={"Seleccionado"} en={"Selected"} /></div>
        <div className="mt-1 text-lg font-bold text-ink-primary">{selectedCacheBytesLabel}</div>
        <div className="text-[11px] text-ink-muted">{selectedCacheFileCount} <T es={"archivo(s)"} en={"file(s)"} /></div>
      </div>
    </div>
  );
}
