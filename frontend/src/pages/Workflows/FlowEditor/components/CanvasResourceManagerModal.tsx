import { T, useTr } from "../../../../lib/i18n";
import { Activity, AlertTriangle, BarChart3, HardDrive, Loader2, RefreshCw, RotateCcw, Table2, Trash2 } from "lucide-react";
import type { Dispatch, SetStateAction } from "react";
import type { UseMutationResult, UseQueryResult } from "@tanstack/react-query";
import type { LucideIcon } from "lucide-react";

import { Modal } from "../../../../components/Modal";
import { friendlyErrorMessage } from "../../../../lib/errors";
import { formatDate } from "../../../../lib/format";
import type { MessageKey } from "../../../../lib/i18n";
import type { EtlCacheCompactLegacyResult, EtlCacheInventory, NodeType, WorkflowDetail } from "../../../../lib/types";
import { CanvasResourceStats } from "./CanvasResourceStats";
import { NODE_META } from "../nodeTypes";
import type { CanvasResourceNodeSummary, CanvasResourceSummary } from "../canvasResourceTypes";

type DeleteCacheFilesResult = {
  workflow_id: number;
  dry_run: boolean;
  deleted_files: number;
  deleted_bytes: number;
  deleted_label: string;
  deleted_paths: string[];
  rejected_paths: string[];
  deleted_xcoms: number;
};

export interface CanvasResourceManagerContext {
  ResourceTopIcon: LucideIcon;
  activeCacheInventoryData?: EtlCacheInventory;
  cacheInventory: UseQueryResult<EtlCacheInventory, Error>;
  canvasResourceSummary: CanvasResourceSummary;
  compactLegacyCache: UseMutationResult<EtlCacheCompactLegacyResult, Error, "workflow" | "all", unknown>;
  deleteCacheFiles: UseMutationResult<DeleteCacheFilesResult, Error, string[], unknown>;
  deleteNodeCache: UseMutationResult<DeleteCacheFilesResult, Error, string, unknown>;
  formatResourceBytes: (value: unknown) => string;
  formatResourceCpuLoad: (value: unknown) => string;
  formatResourceNumber: (value: unknown) => string;
  formatResourceSeconds: (value: unknown) => string;
  knownNodeType: (value: unknown) => NodeType | null;
  legacyCacheFiles: number;
  legacyCacheLabel: string;
  nodeCachePathsByKey: Map<string, string[]>;
  openEtlPreview: (nodeId: string, pathKey?: "output_path" | "report_path" | null) => void;
  resourceActiveNodeCount: number;
  resourceHasCache: boolean;
  resourceLargestFile: EtlCacheInventory["summary"]["largest_files"][number] | null;
  resourceManagerOpen: boolean;
  resourceMeasuredNodeCount: number;
  resourceNodesByConsumption: CanvasResourceNodeSummary[];
  resourcePeakRssLabel: string;
  resourcePeakRssNode: CanvasResourceNodeSummary | null;
  resourcePercent: (value: unknown, total: unknown) => number;
  resourceTopAccent: string;
  resourceTopCpuLabel: string;
  resourceTopCpuNode: CanvasResourceNodeSummary | null;
  resourceTopNode: CanvasResourceNodeSummary | null;
  resourceTopShare: number;
  resourceTopTypeLabel: string;
  resourceTotalBytes: number;
  selectedCacheBytes: number;
  selectedCachePaths: Set<string>;
  setResourceManagerOpen: (open: boolean) => void;
  setSelectedCachePaths: Dispatch<SetStateAction<Set<string>>>;
  t: (key: MessageKey) => string;
  theme: "light" | "dark";
  workflow: WorkflowDetail;
}

interface CanvasResourceManagerModalProps {
  ctx: CanvasResourceManagerContext;
}

export function CanvasResourceManagerModal({ ctx }: CanvasResourceManagerModalProps) {
  const tr = useTr();
  const {
    ResourceTopIcon,
    activeCacheInventoryData,
    cacheInventory,
    canvasResourceSummary,
    compactLegacyCache,
    deleteCacheFiles,
    deleteNodeCache,
    formatResourceBytes,
    formatResourceCpuLoad,
    formatResourceNumber,
    formatResourceSeconds,
    knownNodeType,
    legacyCacheFiles,
    legacyCacheLabel,
    nodeCachePathsByKey,
    openEtlPreview,
    resourceActiveNodeCount,
    resourceHasCache,
    resourceLargestFile,
    resourceMeasuredNodeCount,
    resourceNodesByConsumption,
    resourcePeakRssLabel,
    resourcePeakRssNode,
    resourcePercent,
    resourceTopAccent,
    resourceTopCpuLabel,
    resourceTopCpuNode,
    resourceTopNode,
    resourceTopShare,
    resourceTopTypeLabel,
    resourceTotalBytes,
    selectedCacheBytes,
    selectedCachePaths,
    setResourceManagerOpen,
    setSelectedCachePaths,
    t,
    theme,
    workflow,
    resourceManagerOpen,
  } = ctx;

  return (
      <Modal
        open={resourceManagerOpen}
        onClose={() => {
          setResourceManagerOpen(false);
          setSelectedCachePaths(new Set());
        }}
        title={tr("Recursos y cache", "Resources and cache")}
        widthClassName="max-w-[calc(100vw-1.5rem)] xl:max-w-6xl"
        bodyClassName="max-h-[calc(100vh-12rem)] overflow-y-auto px-4 py-3"
        footer={
          <>
            <button
	              type="button"
	              className="btn-secondary"
	              onClick={() => cacheInventory.refetch()}
	              disabled={cacheInventory.isFetching}
            >
	              {cacheInventory.isFetching ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
	              <T es={"Actualizar"} en={"Refresh"} />
	            </button>
            <button
              type="button"
              className="btn-secondary"
              disabled={legacyCacheFiles === 0 || compactLegacyCache.isPending}
              onClick={() => compactLegacyCache.mutate("workflow")}
              title={
                legacyCacheFiles > 0
                  ? tr("Reescribe referencias antiguas y elimina copias execution_*/frozen_upstream que ya tienen fuente canónica", "Rewrite old references and remove execution_*/frozen_upstream copies that already have canonical source")
                  : tr("No hay snapshots legacy por compactar", "There are no legacy snapshots to compact")
              }
            >
              {compactLegacyCache.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
              <T es={"Compactar legacy"} en={"Compact legacy"} />
            </button>
	            <button
	              type="button"
	              className="btn-danger"
	              disabled={selectedCachePaths.size === 0 || deleteCacheFiles.isPending}
	              onClick={() => deleteCacheFiles.mutate([...selectedCachePaths])}
	              title={tr("Elimina archivos seleccionados dentro del cache administrado", "Delete selected files from the managed cache")}
	            >
              {deleteCacheFiles.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
              <T es={"Eliminar seleccionados"} en={"Delete selected"} />
            </button>
            <button
              type="button"
              className="btn-primary"
	              onClick={() => {
	                setResourceManagerOpen(false);
	                setSelectedCachePaths(new Set());
	              }}
            >
              <T es={"Cerrar"} en={"Close"} />
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-bg-panel p-1">
            <div className="inline-flex items-center gap-2 rounded-md bg-brand-500/15 px-3 py-2 text-xs font-semibold text-ink-primary shadow-sm">
              <HardDrive className="h-3.5 w-3.5" />
              <span><T es={"Este canvas"} en={"This canvas"} /></span>
              <span className="rounded-full border border-current/20 px-1.5 py-0.5 text-[10px] opacity-80">
                {canvasResourceSummary.nodeCount} <T es={"nodo(s)"} en={"node(s)"} />
              </span>
            </div>
            <div className="rounded-md border border-line bg-bg-input px-2 py-1 font-mono text-[10px] text-ink-muted">
              {activeCacheInventoryData?.generated_at ? formatDate(activeCacheInventoryData.generated_at) : tr("sin lectura", "not read")}
            </div>
          </div>

          {cacheInventory.isLoading && (
            <div className="flex min-h-[220px] items-center justify-center rounded-lg border border-line bg-bg-hover/25">
              <div className="flex items-center gap-3 text-sm font-medium text-ink-secondary">
                <Loader2 className="h-5 w-5 animate-spin text-brand-500" />
                <T es={"Leyendo cache administrado..."} en={"Reading managed cache..."} />
              </div>
            </div>
          )}
          {cacheInventory.isError && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
              {friendlyErrorMessage(cacheInventory.error, tr("No se pudo leer el inventario de cache.", "Could not read cache inventory."))}
            </div>
          )}
          {activeCacheInventoryData && (
            <>
              <CanvasResourceStats
                summary={activeCacheInventoryData.summary}
                nodeCount={canvasResourceSummary.nodeCount}
                legacyCacheFiles={legacyCacheFiles}
                legacyCacheLabel={legacyCacheLabel}
                selectedCacheBytesLabel={formatResourceBytes(selectedCacheBytes) || "0 B"}
                selectedCacheFileCount={selectedCachePaths.size}
              />

              <div className="grid gap-3 xl:grid-cols-[1.15fr_1fr]">
                <div className="overflow-hidden rounded-lg border border-line bg-bg-panel">
                  <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
                    <div>
                      <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted"><T es={"Mayor consumo"} en={"Higher consumption"} /></div>
                      <div className="mt-0.5 text-sm font-bold text-ink-primary">
                        {resourceHasCache ? resourceTopNode?.node_name || resourceTopNode?.node_key : tr("Aún no hay caché", "No cache yet")}
                      </div>
                    </div>
                    <span className="rounded-full border border-line bg-bg-input px-2 py-0.5 font-mono text-[11px] font-semibold text-ink-muted">
                      {resourceTopShare}<T es={"% del total"} en={"% of total"} />
                    </span>
                  </div>
                  {resourceHasCache ? (
                    <div className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center">
                      <div
                        className="relative flex h-20 w-28 shrink-0 items-center justify-center rounded-lg border bg-bg-hover/50 shadow-sm"
                        style={{ borderColor: `${resourceTopAccent}66`, boxShadow: `inset 0 3px 0 ${resourceTopAccent}` }}
                      >
                        <span className="absolute -left-1.5 top-1/2 h-3 w-3 -translate-y-1/2 rounded-full border-2 border-bg-panel bg-bg-input" style={{ borderColor: resourceTopAccent }} />
                        <span className="absolute -right-1.5 top-1/2 h-3 w-3 -translate-y-1/2 rounded-full border-2 border-bg-panel bg-bg-input" style={{ borderColor: resourceTopAccent }} />
                        <div className="flex h-12 w-12 items-center justify-center rounded-md border" style={{ color: resourceTopAccent, borderColor: `${resourceTopAccent}55`, background: `${resourceTopAccent}${theme === "dark" ? "1f" : "12"}` }}>
                          <ResourceTopIcon className="h-6 w-6" />
                        </div>
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-md border border-line bg-bg-input px-2 py-1 text-[11px] font-semibold text-ink-secondary">{resourceTopTypeLabel}</span>
                          {resourceTopNode?.node_id ? (
                            <span className="rounded-md border border-sky-300/35 bg-sky-500/10 px-2 py-1 font-mono text-[11px] font-semibold text-sky-700 dark:text-sky-200">ID {resourceTopNode.node_id}</span>
                          ) : null}
                          {resourceTopNode?.node_key ? (
                            <span className="max-w-[260px] truncate rounded-md border border-line bg-bg-input px-2 py-1 font-mono text-[11px] text-ink-muted" title={resourceTopNode.node_key}>{resourceTopNode.node_key}</span>
                          ) : null}
                        </div>
                        <div className="mt-3 flex items-end justify-between gap-3">
                          <div>
                            <div className="text-2xl font-bold text-ink-primary">{resourceTopNode?.size_label || "0 B"}</div>
                            <div className="text-xs text-ink-muted">{Number(resourceTopNode?.file_count || 0)} <T es={"archivo(s) cacheados"} en={"cached file(s)"} /></div>
                          </div>
                          <div className="text-right text-xs text-ink-muted">
                            {resourceTopNode?.resource_peak_rss_label
                              ? `Memoria obs. ${resourceTopNode.resource_peak_rss_label}`
                              : resourceTopNode?.memory_label
                                ? `Datos ${resourceTopNode.memory_label}`
                                : "Recursos no medidos"}
                          </div>
                        </div>
                        <div className="mt-3 h-2 overflow-hidden rounded-full bg-bg-hover">
                          <div className="h-full rounded-full" style={{ width: `${resourceTopShare}%`, background: resourceTopAccent }} />
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="flex min-h-[168px] flex-col items-center justify-center px-6 py-8 text-center">
                      <img
                        src="/dagflow-fox-head.png"
                        alt=""
                        className="h-20 w-20 object-contain opacity-90"
                        draggable={false}
                      />
                      <div className="mt-3 text-base font-bold text-ink-primary"><T es={"Aún no hay caché"} en={"No cache yet"} /></div>
                      <div className="mt-1 max-w-sm text-xs leading-5 text-ink-muted">
                        <T es={"Ejecuta un nodo que genere datos para ver aquí el mayor consumo real del canvas."} en={"Run a node that generates data to see the highest actual consumption of the canvas here."} />
                      </div>
                    </div>
                  )}
                </div>

                <div className="grid gap-3 sm:grid-cols-3 xl:grid-cols-1">
                  <div className="rounded-lg border border-line bg-bg-panel px-4 py-3">
                    <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                      <HardDrive className="h-3.5 w-3.5" />
                      <T es={"Archivo más grande"} en={"Largest file"} />
                    </div>
                    <div className="mt-2 truncate text-sm font-bold text-ink-primary" title={resourceLargestFile?.name || ""}>
                      {resourceLargestFile?.name || tr("Sin archivos", "No files")}
                    </div>
                    <div className="mt-1 text-xs text-ink-muted">{resourceLargestFile?.size_label || "0 B"}{resourceLargestFile?.node_name ? ` · ${resourceLargestFile.node_name}` : ""}</div>
                  </div>
	                  <div className="rounded-lg border border-line bg-bg-panel px-4 py-3">
	                    <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-ink-muted">
	                      <Activity className="h-3.5 w-3.5" />
	                      <T es={"Memoria observada"} en={"Observed memory"} />
	                    </div>
	                    <div className="mt-2 text-sm font-bold text-ink-primary">{resourcePeakRssLabel}</div>
                    <div className="mt-1 truncate text-xs text-ink-muted" title={resourcePeakRssNode?.node_name || resourcePeakRssNode?.node_key || ""}>
                      {resourcePeakRssNode ? resourcePeakRssNode.node_name || resourcePeakRssNode.node_key : tr(`${resourceMeasuredNodeCount} nodo(s) medido(s)`, `${resourceMeasuredNodeCount} measured node(s)`)}
                    </div>
                  </div>
	                  <div className="rounded-lg border border-line bg-bg-panel px-4 py-3">
	                    <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-ink-muted">
	                      <BarChart3 className="h-3.5 w-3.5" />
	                      <T es={"CPU observado"} en={"Observed CPU"} />
	                    </div>
                    <div className="mt-2 text-sm font-bold text-ink-primary">{resourceTopCpuLabel}</div>
                    <div className="mt-1 truncate text-xs text-ink-muted" title={resourceTopCpuNode?.node_name || resourceTopCpuNode?.node_key || ""}>
                      {resourceTopCpuNode
                        ? `${resourceTopCpuNode.node_name || resourceTopCpuNode.node_key}${resourceTopCpuNode.resource_wall_seconds ? ` · ${formatResourceSeconds(resourceTopCpuNode.resource_wall_seconds)}` : ""}`
                        : tr(`${resourceActiveNodeCount} nodo(s) con cache activo`, `${resourceActiveNodeCount} node(s) with active cache`)}
                    </div>
                  </div>
                  <div className={`rounded-lg border px-4 py-3 sm:col-span-3 xl:col-span-1 ${legacyCacheFiles > 0 ? "border-amber-300 bg-amber-50 dark:border-amber-500/40 dark:bg-amber-500/10" : "border-line bg-bg-panel"}`}>
                    <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                      <AlertTriangle className="h-3.5 w-3.5" />
                      <T es={"Compactación"} en={"Compaction"} />
                    </div>
                    <div className="mt-2 text-sm font-bold text-ink-primary">{legacyCacheLabel}</div>
                    <div className="mt-1 text-xs text-ink-muted">{legacyCacheFiles > 0 ? `${legacyCacheFiles} snapshot(s) legacy` : tr("Sin duplicados legacy", "No legacy duplicates")}</div>
                  </div>
                </div>
              </div>

              <div className="rounded-lg border border-line bg-bg-panel">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2">
                  <div>
	                    <div className="text-sm font-bold text-ink-primary"><T es={"Consumo por nodo"} en={"Consumption per node"} /></div>
	                    <div className="text-[11px] text-ink-muted"><T es={"Disco exacto, memoria de datos y recursos observados durante la ejecución."} en={"Exact disk, data memory and resources observed during execution."} /></div>
                  </div>
                  <span className="rounded-full border border-line bg-bg-input px-2 py-0.5 text-[11px] font-semibold text-ink-muted">
	                    {activeCacheInventoryData.root}
	                  </span>
	                </div>
	                <div className="grid gap-3 p-3 md:grid-cols-2 xl:grid-cols-3">
                  {resourceNodesByConsumption.slice(0, 12).map((node, index) => {
                      const nodeType = knownNodeType(node.node_type);
                      const meta = nodeType && nodeType in NODE_META ? NODE_META[nodeType as keyof typeof NODE_META] : NODE_META.python_project;
                      const Icon = meta.icon;
                      const accent = theme === "dark" ? meta.darkColor : meta.color;
                      const nodeSize = Number(node.size_bytes || 0);
                      const share = resourcePercent(nodeSize, resourceTotalBytes);
                      const barWidth = nodeSize > 0 ? Math.max(share, 2) : 0;
                      const isTop = Boolean(resourceTopNode && node.node_key === resourceTopNode.node_key && nodeSize > 0);
                      const typeLabel = nodeType ? t(meta.labelKey) : "Nodo";
                      const nodeCachePaths = nodeCachePathsByKey.get(node.node_key) ?? [];
                      const deletingThisNode = deleteNodeCache.isPending && deleteNodeCache.variables === node.node_key;
                      return (
                        <div
                          key={`${node.workflow_id ?? workflow.id}:${node.node_key}`}
                          className={`relative overflow-hidden rounded-lg border bg-bg-panel px-3 py-3 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md ${isTop ? "ring-1 ring-amber-300/70 dark:ring-amber-400/40" : "border-line"}`}
                        >
                          <div className="absolute inset-x-0 top-0 h-1" style={{ background: nodeSize > 0 ? accent : "transparent" }} />
                          <div className="flex items-start gap-3">
                            <div
                              className="relative flex h-12 w-14 shrink-0 items-center justify-center rounded-lg border bg-bg-hover/40"
                              style={{ borderColor: `${accent}55` }}
                            >
                              <span className="absolute -left-1 top-1/2 h-2.5 w-2.5 -translate-y-1/2 rounded-full border bg-bg-panel" style={{ borderColor: accent }} />
                              <span className="absolute -right-1 top-1/2 h-2.5 w-2.5 -translate-y-1/2 rounded-full border bg-bg-panel" style={{ borderColor: accent }} />
                              <Icon className="h-5 w-5" style={{ color: accent }} />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="truncate text-sm font-bold text-ink-primary">{node.node_name || node.node_key}</div>
                                  <div className="mt-0.5 truncate text-[11px] font-semibold text-ink-muted">{typeLabel}</div>
                                </div>
                                <div className="flex shrink-0 items-center gap-1">
                                  {isTop ? (
                                    <span className="rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-700 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200"><T es={"Arriba"} en={"Above"} /></span>
                                  ) : (
                                    <span className="font-mono text-[11px] font-semibold text-ink-muted">#{index + 1}</span>
                                  )}
                                  <button
                                    type="button"
                                    className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-rose-300/60 bg-rose-50 text-rose-600 transition hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-45 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200"
                                    disabled={nodeCachePaths.length === 0 || deleteNodeCache.isPending}
                                    title={nodeCachePaths.length > 0 ? tr("Eliminar cache de este nodo", "Delete cache from this node") : tr("Este nodo no tiene archivos de cache", "This node has no cache files")}
                                    onClick={() => deleteNodeCache.mutate(node.node_key)}
                                  >
                                    {deletingThisNode ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                                  </button>
                                </div>
                              </div>
                              <div className="mt-2 flex flex-wrap gap-1 text-[10px] text-ink-muted">
                                {node.node_id ? (
                                  <span className="rounded border border-sky-300/35 bg-sky-500/10 px-1.5 py-0.5 font-mono text-sky-700 dark:text-sky-200">ID {node.node_id}</span>
                                ) : (
                                  <span className="rounded border border-line bg-bg-input px-1.5 py-0.5 font-semibold"><T es={"sin ID"} en={"no ID"} /></span>
                                )}
                                <span className="max-w-[150px] truncate rounded border border-line bg-bg-input px-1.5 py-0.5 font-mono" title={node.node_key}>{node.node_key}</span>
                              </div>
                            </div>
                          </div>
                          <div className="mt-3 flex items-center justify-between gap-3">
                            <div>
                              <div className="font-mono text-sm font-bold text-ink-primary">{node.size_label}</div>
                              <div className="text-[11px] text-ink-muted">{node.file_count} <T es={"archivo(s)"} en={"file(s)"} /></div>
                            </div>
                            <div className="text-right">
                              <div className="font-mono text-xs font-semibold text-ink-secondary">{share}%</div>
                              <div className="text-[11px] text-ink-muted"><T es={"del cache"} en={"from the cache"} /></div>
                            </div>
                          </div>
                          <div className="mt-2 h-2 overflow-hidden rounded-full bg-bg-hover">
                            <div className="h-full rounded-full" style={{ width: `${barWidth}%`, background: accent }} />
                          </div>
                          <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] text-ink-secondary">
	                            <span className="rounded border border-line bg-bg-input px-1.5 py-0.5"><T es={"Datos"} en={"Data"} /> {node.memory_label || "no medida"}</span>
	                            <span className="rounded border border-line bg-bg-input px-1.5 py-0.5"><T es={"Memoria obs."} en={"Obs memory"} /> {node.resource_peak_rss_label || "no medida"}</span>
	                            <span className="rounded border border-line bg-bg-input px-1.5 py-0.5"><T es={"Observaciones de CPU."} en={"CPU observations."} /> {formatResourceCpuLoad(node.resource_cpu_percent_avg) || "n/d"}</span>
                            {node.largest_file?.name ? (
                              <span className="max-w-full truncate rounded border border-line bg-bg-input px-1.5 py-0.5" title={node.largest_file.name}><T es={"Alcalde:"} en={"Mayor:"} /> {node.largest_file.size_label}</span>
                            ) : null}
                          </div>
                        </div>
                      );
                    })}
	                  {resourceNodesByConsumption.length === 0 && (
	                    <div className="rounded-lg border border-dashed border-line px-3 py-6 text-center text-sm text-ink-muted">
	                      <T es={"No hay recursos para mostrar."} en={"There are no resources to display."} />
	                    </div>
	                  )}
                </div>
              </div>

              <div className="overflow-hidden rounded-lg border border-line bg-bg-panel">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2">
                  <div className="text-sm font-bold text-ink-primary"><T es={"Archivos cacheados"} en={"Cached files"} /></div>
                  <button
                    type="button"
                    className="btn-secondary h-8 text-xs"
	                    disabled={activeCacheInventoryData.items.length === 0}
	                    onClick={() => {
	                      const allSelected =
	                        activeCacheInventoryData.items.length > 0 &&
	                        selectedCachePaths.size === activeCacheInventoryData.items.length;
                      setSelectedCachePaths(allSelected ? new Set() : new Set(activeCacheInventoryData.items.map((item) => item.path)));
	                    }}
	                  >
	                    {activeCacheInventoryData.items.length > 0 && selectedCachePaths.size === activeCacheInventoryData.items.length
	                      ? tr("Limpiar selección", "Clear selection")
	                      : tr("Seleccionar todo", "Select all")}
                  </button>
                </div>
                <div className="max-h-[420px] overflow-auto">
                  <table className="min-w-full divide-y divide-line text-left text-xs">
                    <thead className="sticky top-0 z-10 bg-bg-panel">
                      <tr className="text-[10px] uppercase tracking-wider text-ink-muted">
                        <th className="w-10 px-3 py-2"></th>
                        <th className="px-3 py-2"><T es="Archivo" en="File" /></th>
                        <th className="px-3 py-2"><T es={"Nodo"} en={"Node"} /></th>
                        <th className="px-3 py-2"><T es={"Tamaño"} en={"Size"} /></th>
	                        <th className="px-3 py-2"><T es={"Datos / recursos"} en={"Data/resources"} /></th>
                        <th className="px-3 py-2"><T es={"Filas"} en={"Rows"} /></th>
                        <th className="px-3 py-2"><T es={"Acciones"} en={"Actions"} /></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
		                      {activeCacheInventoryData.items.map((item) => {
                        const selectedPath = selectedCachePaths.has(item.path);
                        return (
                          <tr key={item.path} className={selectedPath ? "bg-brand-500/10" : "hover:bg-bg-hover/45"}>
                            <td className="px-3 py-2 align-top">
	                              <input
	                                type="checkbox"
	                                checked={selectedPath}
	                                onChange={(event) => {
	                                  setSelectedCachePaths((current) => {
                                    const next = new Set(current);
                                    if (event.target.checked) next.add(item.path);
                                    else next.delete(item.path);
                                    return next;
                                  });
                                }}
                                aria-label={tr(`Seleccionar ${item.name}`, `Select ${item.name}`)}
                              />
                            </td>
                            <td className="max-w-[360px] px-3 py-2 align-top">
                              <div className="truncate font-semibold text-ink-primary" title={item.path}>{item.name}</div>
                              <div className="mt-0.5 truncate font-mono text-[10px] text-ink-muted" title={item.relative_path}>
                                {item.relative_path}
                              </div>
                              <div className="mt-1 flex flex-wrap gap-1">
                                <span className="rounded border border-line bg-bg-input px-1.5 py-0.5 text-[10px] font-semibold text-ink-muted">
                                  {item.format}
                                </span>
                                {item.referenced && (
                                  <span className="rounded border border-emerald-300 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:border-emerald-500/40 dark:bg-emerald-500/10 dark:text-emerald-200">
                                    <T es={"referenciado"} en={"referenced"} />
                                  </span>
                                )}
                                {item.legacy_frozen_upstream && (
                                  <span className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
                                    <T es={"legado"} en={"legacy"} />
                                  </span>
                                )}
                              </div>
                            </td>
	                            <td className="min-w-[180px] px-3 py-2 align-top text-[11px] text-ink-secondary">
	                              <div className="font-semibold text-ink-primary">{item.node_name ?? item.node_key ?? tr("sin referencia", "no reference")}</div>
	                              <div className="mt-0.5 flex flex-wrap gap-1">
	                                {item.node_id ? (
	                                  <span className="rounded border border-sky-300/35 bg-sky-500/10 px-1.5 py-0.5 font-mono text-sky-700 dark:text-sky-200">
	                                    ID {item.node_id}
	                                  </span>
	                                ) : null}
	                                {item.node_key ? (
	                                  <span className="rounded border border-line bg-bg-input px-1.5 py-0.5 font-mono text-ink-muted">{item.node_key}</span>
	                                ) : null}
	                              </div>
	                              {item.execution_id ? <div className="mt-0.5 font-mono text-ink-muted"><T es={"ejecutivo #"} en={"executive #"} />{item.execution_id}</div> : null}
	                            </td>
                            <td className="whitespace-nowrap px-3 py-2 align-top font-mono text-[11px] text-ink-primary">
                              {item.size_label}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 align-top font-mono text-[11px] text-ink-secondary">
	                              <div>{item.memory_label ? `datos ${item.memory_label}` : "datos n/d"}</div>
	                              <div className="text-ink-muted">
	                                {item.resource_peak_rss_label ? `mem obs. ${item.resource_peak_rss_label}` : "mem obs. n/d"}
	                                {item.resource_cpu_percent_avg != null ? ` · cpu obs. ${formatResourceCpuLoad(item.resource_cpu_percent_avg)}` : ""}
	                              </div>
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 align-top font-mono text-[11px] text-ink-secondary">
                              {item.row_count == null ? "" : formatResourceNumber(item.row_count)}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 align-top">
                              <button
	                                type="button"
	                                className="btn-secondary h-8 text-xs"
	                                disabled={!item.previewable || !item.node_key}
                                onClick={() => {
                                  if (!item.node_key) return;
                                  setResourceManagerOpen(false);
                                  openEtlPreview(item.node_key, item.xcom_keys?.includes("report_path") ? "report_path" : null);
                                }}
                              >
                                <Table2 className="h-3.5 w-3.5" />
                                Preview
                              </button>
                            </td>
                          </tr>
                        );
                      })}
	                      {activeCacheInventoryData.items.length === 0 && (
                        <tr>
                          <td colSpan={7} className="px-3 py-8 text-center text-sm text-ink-muted">
                            <T es={"No hay archivos cacheados."} en={"There are no cached files."} />
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>
      </Modal>


  );
}
