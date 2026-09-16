import { T, useTr } from "../../lib/i18n";
import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Database,
  GitBranch,
  HardDrive,
  Loader2,
  RefreshCw,
  RotateCcw,
  Table2,
  Trash2,
  type LucideIcon,
} from "lucide-react";

import { PageHeader } from "../../components/PageHeader";
import { PageLoading } from "../../components/PageLoading";
import { useToast } from "../../components/Toast";
import { useTheme } from "../../hooks/useTheme";
import { EtlApi } from "../../lib/api";
import { friendlyErrorMessage } from "../../lib/errors";
import { formatDate } from "../../lib/format";
import { useLanguage } from "../../lib/i18n";
import { isTunneledAccess, pollInterval } from "../../lib/networkProfile";
import type { EtlCacheInventoryItem, NodeType } from "../../lib/types";
import { NODE_META } from "../Workflows/FlowEditor/nodeTypes";

interface WorkflowResourceRow {
  workflow_id: number | null;
  workflow_name: string;
  total_bytes: number;
  total_label: string;
  file_count: number;
  node_count: number;
}

interface DeleteNodePayload {
  workflowId: number;
  nodeKey: string;
  paths: string[];
}

function formatResourceBytes(value: unknown): string {
  const bytes = Number(value);
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let size = bytes / 1024;
  let index = 0;
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024;
    index += 1;
  }
  return size >= 10 ? `${size.toFixed(0)} ${units[index]}` : `${size.toFixed(1)} ${units[index]}`;
}

function formatResourceNumber(value: unknown): string {
  const number = Number(value);
  if (!Number.isFinite(number)) return "";
  return new Intl.NumberFormat().format(number);
}

function formatResourceCpuPercent(value: unknown): string {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return "";
  return `${number >= 10 ? number.toFixed(0) : number.toFixed(1)}%`;
}

function formatResourceCpuLoad(value: unknown): string {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return "";
  if (number >= 100) {
    const cores = number / 100;
    return `${cores >= 10 ? cores.toFixed(0) : cores.toFixed(1)} cores`;
  }
  return formatResourceCpuPercent(number);
}

function formatResourceSeconds(value: unknown): string {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return "";
  if (number < 1) return `${Math.round(number * 1000)} ms`;
  if (number < 60) return `${number.toFixed(number < 10 ? 1 : 0)} s`;
  const minutes = Math.floor(number / 60);
  const seconds = Math.round(number % 60);
  return `${minutes}m ${seconds}s`;
}

function resourcePercent(value: unknown, total: unknown): number {
  const numerator = Number(value);
  const denominator = Number(total);
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((numerator / denominator) * 100)));
}

function knownNodeType(value: unknown): NodeType | null {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(NODE_META, value)
    ? (value as NodeType)
    : null;
}

function nodeCacheMapKey(workflowId: number | null | undefined, nodeKey: string) {
  return `${workflowId ?? "global"}:${nodeKey}`;
}

function KpiCard({
  icon: Icon,
  label,
  value,
  caption,
  tone = "neutral",
}: {
  icon: LucideIcon;
  label: string;
  value: string | number;
  caption: string;
  tone?: "neutral" | "warning" | "good";
}) {
  const toneClass =
    tone === "warning"
      ? "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100"
      : tone === "good"
        ? "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-500/40 dark:bg-emerald-500/10 dark:text-emerald-100"
        : "border-line bg-bg-panel";
  return (
    <div className={`rounded-xl border px-4 py-3 shadow-card ${toneClass}`}>
      <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-ink-muted">
        <Icon className="h-3.5 w-3.5" />
        {label}
      </div>
      <div className="mt-2 truncate text-2xl font-bold text-ink-primary">{value}</div>
      <div className="mt-1 truncate text-xs text-ink-muted">{caption}</div>
    </div>
  );
}

function workflowRowsFromItems(items: EtlCacheInventoryItem[]): WorkflowResourceRow[] {
  const rows = new Map<string, WorkflowResourceRow & { nodeKeys: Set<string> }>();
  for (const item of items) {
    const key = String(item.workflow_id ?? "sin-workflow");
    const existing =
      rows.get(key) ??
      {
        workflow_id: item.workflow_id ?? null,
        workflow_name: item.workflow_name || (item.workflow_id ? `Workflow ${item.workflow_id}` : "Sin workflow"),
        total_bytes: 0,
        total_label: "0 B",
        file_count: 0,
        node_count: 0,
        nodeKeys: new Set<string>(),
      };
    existing.total_bytes += Number(item.size_bytes || 0);
    existing.file_count += 1;
    const keys = item.node_keys?.length ? item.node_keys : item.node_key ? [item.node_key] : [];
    keys.forEach((nodeKey) => existing.nodeKeys.add(nodeKey));
    rows.set(key, existing);
  }
  return [...rows.values()]
    .map((row) => ({
      workflow_id: row.workflow_id,
      workflow_name: row.workflow_name,
      total_bytes: row.total_bytes,
      total_label: formatResourceBytes(row.total_bytes),
      file_count: row.file_count,
      node_count: row.nodeKeys.size,
    }))
    .sort((left, right) => right.total_bytes - left.total_bytes);
}

export function ResourcesGovernance() {
  const tr = useTr();
  const { t } = useLanguage();
  const { theme } = useTheme();
  const toast = useToast();
  const qc = useQueryClient();
  const tunneledAccess = isTunneledAccess();

  const inventory = useQuery({
    queryKey: ["etl-cache-inventory", "all"],
    queryFn: EtlApi.cacheInventoryAll,
    staleTime: 15_000,
    refetchOnMount: "always",
    refetchInterval: tunneledAccess ? false : pollInterval(20_000, 60_000),
    retry: 1,
  });

  const compactLegacy = useMutation({
    mutationFn: () => EtlApi.compactLegacyCache(null),
    onSuccess: (result) => {
      qc.invalidateQueries({ queryKey: ["etl-cache-inventory"] });
      qc.invalidateQueries({ queryKey: ["dashboard-bootstrap"] });
      toast.success(
        tr("Cache legacy compactado", "Compacted legacy cache"),
        tr(`${result.xcoms_rewritten} referencia(s), ${result.deleted_files} archivo(s), ${result.deleted_label} liberados`, `${result.xcoms_rewritten} reference(s), ${result.deleted_files} file(s), ${result.deleted_label} freed`),
      );
    },
    onError: (error: any) => {
      toast.error(tr("No se pudo compactar cache", "The cache could not be compacted"), friendlyErrorMessage(error, "Revisa permisos y vuelve a intentar."));
    },
  });

  const deleteNodeCache = useMutation({
    mutationFn: ({ workflowId, paths }: DeleteNodePayload) =>
      EtlApi.deleteCacheFiles(workflowId, paths, { delete_xcom_rows: true }),
    onSuccess: (result, payload) => {
      qc.invalidateQueries({ queryKey: ["etl-cache-inventory"] });
      qc.invalidateQueries({ queryKey: ["etl-runtime-states", payload.workflowId] });
      qc.invalidateQueries({ queryKey: ["dashboard-bootstrap"] });
      toast.success(tr("Cache del nodo eliminado", "Node cache cleared"), tr(`${result.deleted_files} archivo(s), ${result.deleted_label} liberados`, `${result.deleted_files} file(s), ${result.deleted_label} freed`));
    },
    onError: (error: any) => {
      toast.error(tr("No se pudo limpiar el nodo", "The node could not be cleared"), friendlyErrorMessage(error, "Revisa permisos y vuelve a intentar."));
    },
  });

  const data = inventory.data;
  const cacheNodes = useMemo(
    () =>
      [...(data?.nodes ?? [])].sort((left, right) => {
        const sizeDelta = Number(right.size_bytes || 0) - Number(left.size_bytes || 0);
        if (sizeDelta !== 0) return sizeDelta;
        const fileDelta = Number(right.file_count || 0) - Number(left.file_count || 0);
        if (fileDelta !== 0) return fileDelta;
        return String(left.node_name || left.node_key).localeCompare(String(right.node_name || right.node_key));
      }),
    [data?.nodes],
  );
  const nodePathsByKey = useMemo(() => {
    const entries = new Map<string, Set<string>>();
    for (const item of data?.items ?? []) {
      const keys = item.node_keys?.length ? item.node_keys : item.node_key ? [item.node_key] : [];
      for (const key of keys) {
        const mapKey = nodeCacheMapKey(item.workflow_id, key);
        const current = entries.get(mapKey) ?? new Set<string>();
        current.add(item.path);
        entries.set(mapKey, current);
      }
    }
    return new Map([...entries.entries()].map(([key, value]) => [key, [...value]]));
  }, [data?.items]);
  const workflowRows = useMemo(() => workflowRowsFromItems(data?.items ?? []), [data?.items]);
  const resourceTotalBytes = Number(data?.summary.total_bytes ?? 0);
  const topNode = cacheNodes.find((node) => Number(node.size_bytes || 0) > 0) ?? null;
  const hasCache = Boolean(topNode && resourceTotalBytes > 0);
  const topNodeShare = topNode ? resourcePercent(topNode.size_bytes, resourceTotalBytes) : 0;
  const largestFile = data?.summary.largest_files?.[0] ?? null;
  const peakRssNode = useMemo(
    () =>
      [...(data?.nodes ?? [])]
        .filter((node) => Number(node.resource_peak_rss_bytes || 0) > 0)
        .sort((left, right) => Number(right.resource_peak_rss_bytes || 0) - Number(left.resource_peak_rss_bytes || 0))[0] ?? null,
    [data?.nodes],
  );
  const topCpuNode = useMemo(
    () =>
      [...(data?.nodes ?? [])]
        .filter((node) => Number(node.resource_cpu_percent_avg || 0) > 0 || Number(node.resource_cpu_percent_peak || 0) > 0)
        .sort((left, right) => {
          const avgDelta = Number(right.resource_cpu_percent_avg || 0) - Number(left.resource_cpu_percent_avg || 0);
          if (avgDelta !== 0) return avgDelta;
          return Number(right.resource_cpu_percent_peak || 0) - Number(left.resource_cpu_percent_peak || 0);
        })[0] ?? null,
    [data?.nodes],
  );
  const legacyFiles = Number(data?.summary.legacy_frozen_files ?? 0);
  const legacyLabel = data?.summary.legacy_frozen_label ?? "0 B";
  const topNodeType = knownNodeType(topNode?.node_type);
  const topMeta = topNodeType ? NODE_META[topNodeType] : NODE_META.python_project;
  const TopIcon = topMeta.icon;
  const topAccent = theme === "dark" ? topMeta.darkColor : topMeta.color;
  const topTypeLabel = topNodeType ? t(topMeta.labelKey) : "Nodo";

  if (inventory.isLoading && !data) {
    return <PageLoading description={tr("Leyendo recursos de Dagflow...", "Reading Dagflow resources...")} />;
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title={tr("Recursos Dagflow", "Dagflow Resources")}
        subtitle={tr("Gobierno global del cache administrado, archivos legacy y consumo observado por nodo.", "Global governance of managed cache, legacy files and observed consumption per node.")}
        actions={
          <>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => inventory.refetch()}
              disabled={inventory.isFetching}
            >
              {inventory.isFetching ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
              <T es={"Actualizar"} en={"Refresh"} />
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => compactLegacy.mutate()}
              disabled={legacyFiles === 0 || compactLegacy.isPending}
              title={legacyFiles > 0 ? tr("Compacta snapshots legacy de todos los flujos", "Compact legacy snapshots of all flows") : tr("No hay snapshots legacy por compactar", "There are no legacy snapshots to compact")}
            >
              {compactLegacy.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
              <T es={"Compactar legacy"} en={"Compact legacy"} />
            </button>
          </>
        }
      />

      {inventory.isError && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
          {friendlyErrorMessage(inventory.error, tr("No se pudo leer el inventario global de cache.", "Could not read global cache inventory."))}
        </div>
      )}

      {data && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-bg-panel px-4 py-3 shadow-card">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-2 rounded-lg bg-brand-500/15 px-3 py-2 text-xs font-semibold text-ink-primary">
                <HardDrive className="h-3.5 w-3.5" />
                <T es={"Todo Dagflow"} en={"All Dagflow"} />
                <span className="rounded-full border border-current/20 px-1.5 py-0.5 text-[10px] opacity-80">
                  {data.summary.workflow_count ?? workflowRows.length} <T es={"flujo(s)"} en={"flow(s)"} />
                </span>
              </span>
              <span className="rounded-lg border border-line bg-bg-input px-3 py-2 font-mono text-[11px] text-ink-muted">
                {data.root}
              </span>
            </div>
            <span className="rounded-lg border border-line bg-bg-input px-3 py-2 font-mono text-[11px] text-ink-muted">
              {formatDate(data.generated_at)}
            </span>
          </div>

          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
            <KpiCard icon={Database} label={tr("Cache total", "Total cache")} value={data.summary.total_label} caption={`${data.summary.total_files} archivo(s)`} />
            <KpiCard icon={HardDrive} label={tr("Referenciado", "Referenced")} value={data.summary.referenced_label} caption={`${data.summary.referenced_files} con XCom`} tone="good" />
            <KpiCard icon={GitBranch} label={tr("Nodos", "Nodes")} value={data.summary.node_count} caption="inventariados" />
            <KpiCard icon={AlertTriangle} label="Legacy" value={legacyLabel} caption={`${legacyFiles} snapshot(s)`} tone={legacyFiles > 0 ? "warning" : "neutral"} />
            <KpiCard icon={Table2} label={tr("Archivo mayor", "Largest file")} value={largestFile?.size_label ?? "0 B"} caption={largestFile?.name ?? "sin archivos"} />
          </div>

          <div className="grid gap-3 xl:grid-cols-[1.2fr_1fr]">
            <section className="overflow-hidden rounded-xl border border-line bg-bg-panel shadow-card">
              <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted"><T es={"Mayor consumo"} en={"Higher consumption"} /></div>
                  <div className="mt-0.5 text-sm font-bold text-ink-primary">{hasCache ? topNode?.node_name || topNode?.node_key : tr("Aún no hay caché", "No cache yet")}</div>
                </div>
                <span className="rounded-full border border-line bg-bg-input px-2 py-0.5 font-mono text-[11px] font-semibold text-ink-muted">
                  {topNodeShare}<T es={"% del total"} en={"% of total"} />
                </span>
              </div>
              {hasCache ? (
                <div className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center">
                  <div
                    className="relative flex h-24 w-32 shrink-0 items-center justify-center rounded-xl border bg-bg-hover/50 shadow-sm"
                    style={{ borderColor: `${topAccent}66`, boxShadow: `inset 0 3px 0 ${topAccent}` }}
                  >
                    <span className="absolute -left-1.5 top-1/2 h-3 w-3 -translate-y-1/2 rounded-full border-2 border-bg-panel bg-bg-input" style={{ borderColor: topAccent }} />
                    <span className="absolute -right-1.5 top-1/2 h-3 w-3 -translate-y-1/2 rounded-full border-2 border-bg-panel bg-bg-input" style={{ borderColor: topAccent }} />
                    <div className="flex h-14 w-14 items-center justify-center rounded-lg border" style={{ color: topAccent, borderColor: `${topAccent}55`, background: `${topAccent}${theme === "dark" ? "1f" : "12"}` }}>
                      <TopIcon className="h-7 w-7" />
                    </div>
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-md border border-line bg-bg-input px-2 py-1 text-[11px] font-semibold text-ink-secondary">{topTypeLabel}</span>
                      {topNode?.node_id ? (
                        <span className="rounded-md border border-sky-300/35 bg-sky-500/10 px-2 py-1 font-mono text-[11px] font-semibold text-sky-700 dark:text-sky-200">ID {topNode.node_id}</span>
                      ) : null}
                      {topNode?.node_key ? (
                        <span className="max-w-[260px] truncate rounded-md border border-line bg-bg-input px-2 py-1 font-mono text-[11px] text-ink-muted" title={topNode.node_key}>{topNode.node_key}</span>
                      ) : null}
                      {topNode?.workflow_name ? (
                        <span className="max-w-[260px] truncate rounded-md border border-line bg-bg-input px-2 py-1 text-[11px] text-ink-muted" title={topNode.workflow_name}>{topNode.workflow_name}</span>
                      ) : null}
                    </div>
                    <div className="mt-3 flex items-end justify-between gap-3">
                      <div>
                        <div className="text-3xl font-bold text-ink-primary">{topNode?.size_label || "0 B"}</div>
                        <div className="text-xs text-ink-muted">{Number(topNode?.file_count || 0)} <T es={"archivo(s) cacheados"} en={"cached file(s)"} /></div>
                      </div>
	                    <div className="text-right text-xs text-ink-muted">
	                      {topNode?.resource_peak_rss_label
	                        ? `Memoria obs. ${topNode.resource_peak_rss_label}`
	                        : topNode?.memory_label
	                          ? `Datos ${topNode.memory_label}`
                            : "Recursos no medidos"}
                      </div>
                    </div>
                    <div className="mt-3 h-2 overflow-hidden rounded-full bg-bg-hover">
                      <div className="h-full rounded-full" style={{ width: `${topNodeShare}%`, background: topAccent }} />
                    </div>
                  </div>
                </div>
              ) : (
                <div className="flex min-h-[212px] flex-col items-center justify-center px-6 py-10 text-center">
                  <img
                    src="/dagflow-fox-head.png"
                    alt=""
                    className="h-24 w-24 object-contain opacity-90"
                    draggable={false}
                  />
                  <div className="mt-3 text-lg font-bold text-ink-primary"><T es={"Aún no hay caché"} en={"No cache yet"} /></div>
                  <div className="mt-1 max-w-md text-sm leading-6 text-ink-muted">
                    <T es={"Ejecuta flujos con nodos que generen datos para ver aquí el mayor consumo real de Dagflow."} en={"Run flows with nodes that generate data to see the highest actual Dagflow consumption here."} />
                  </div>
                </div>
              )}
            </section>

            <section className="grid gap-3 sm:grid-cols-3 xl:grid-cols-1">
	              <KpiCard
	                icon={Activity}
	                label={tr("Memoria observada", "Observed memory")}
	                value={peakRssNode?.resource_peak_rss_label || formatResourceBytes(peakRssNode?.resource_peak_rss_bytes)}
	                caption={peakRssNode?.node_name || peakRssNode?.node_key || "sin medición"}
	              />
	              <KpiCard
	                icon={BarChart3}
	                label={tr("CPU observado", "Observed CPU")}
	                value={formatResourceCpuLoad(topCpuNode?.resource_cpu_percent_avg ?? topCpuNode?.resource_cpu_percent_peak) || "n/d"}
	                caption={
	                  topCpuNode
                    ? `${topCpuNode.node_name || topCpuNode.node_key}${topCpuNode.resource_wall_seconds ? ` - ${formatResourceSeconds(topCpuNode.resource_wall_seconds)}` : ""}`
                    : "sin medición"
                }
              />
              <KpiCard
                icon={AlertTriangle}
                label={tr("Compactación", "Compaction")}
                value={legacyLabel}
                caption={legacyFiles > 0 ? "hay copias legacy recuperables" : "sin duplicados legacy"}
                tone={legacyFiles > 0 ? "warning" : "neutral"}
              />
            </section>
          </div>

          <section className="rounded-xl border border-line bg-bg-panel shadow-card">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
              <div>
                <h2 className="text-sm font-bold text-ink-primary"><T es={"Consumo por nodo"} en={"Consumption per node"} /></h2>
                <p className="text-[11px] text-ink-muted"><T es={"Nodos inventariados en todos los flujos, tengan cache o no."} en={"Nodes inventoried in all flows, whether cached or not."} /></p>
              </div>
              <span className="rounded-full border border-line bg-bg-input px-2 py-0.5 text-[11px] font-semibold text-ink-muted">
                {cacheNodes.length} <T es={"nodo(s)"} en={"node(s)"} />
              </span>
            </div>
            <div className="grid gap-3 p-4 md:grid-cols-2 xl:grid-cols-3">
              {cacheNodes.slice(0, 12).map((node, index) => {
                const nodeType = knownNodeType(node.node_type);
                const meta = nodeType ? NODE_META[nodeType] : NODE_META.python_project;
                const Icon = meta.icon;
                const accent = theme === "dark" ? meta.darkColor : meta.color;
                const share = resourcePercent(node.size_bytes, resourceTotalBytes);
                const width = Number(node.size_bytes || 0) > 0 ? Math.max(share, 2) : 0;
                const paths = nodePathsByKey.get(nodeCacheMapKey(node.workflow_id, node.node_key)) ?? [];
                const canDelete = typeof node.workflow_id === "number" && paths.length > 0;
                const deleting =
                  deleteNodeCache.isPending &&
                  deleteNodeCache.variables?.workflowId === node.workflow_id &&
                  deleteNodeCache.variables?.nodeKey === node.node_key;
                return (
                  <div key={nodeCacheMapKey(node.workflow_id, node.node_key)} className="relative overflow-hidden rounded-xl border border-line bg-bg-panel px-3 py-3 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md">
                    <div className="absolute inset-x-0 top-0 h-1" style={{ background: accent }} />
                    <div className="flex items-start gap-3">
                      <div className="relative flex h-12 w-14 shrink-0 items-center justify-center rounded-lg border bg-bg-hover/40" style={{ borderColor: `${accent}55` }}>
                        <span className="absolute -left-1 top-1/2 h-2.5 w-2.5 -translate-y-1/2 rounded-full border bg-bg-panel" style={{ borderColor: accent }} />
                        <span className="absolute -right-1 top-1/2 h-2.5 w-2.5 -translate-y-1/2 rounded-full border bg-bg-panel" style={{ borderColor: accent }} />
                        <Icon className="h-5 w-5" style={{ color: accent }} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="truncate text-sm font-bold text-ink-primary">{node.node_name || node.node_key}</div>
                            <div className="mt-0.5 truncate text-[11px] font-semibold text-ink-muted">{nodeType ? t(meta.labelKey) : tr("Nodo", "Node")}</div>
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            <span className="font-mono text-[11px] font-semibold text-ink-muted">#{index + 1}</span>
                            <button
                              type="button"
                              className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-rose-300/60 bg-rose-50 text-rose-600 transition hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-45 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200"
                              disabled={!canDelete || deleteNodeCache.isPending}
                              title={canDelete ? tr("Eliminar cache de este nodo", "Delete cache from this node") : tr("Este nodo no tiene cache eliminable desde esta vista", "This node does not have cache that can be deleted from this view")}
                              onClick={() => {
                                if (!canDelete || typeof node.workflow_id !== "number") return;
                                deleteNodeCache.mutate({ workflowId: node.workflow_id, nodeKey: node.node_key, paths });
                              }}
                            >
                              {deleting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                            </button>
                          </div>
                        </div>
                        <div className="mt-2 flex flex-wrap gap-1 text-[10px] text-ink-muted">
                          {node.node_id ? (
                            <span className="rounded border border-sky-300/35 bg-sky-500/10 px-1.5 py-0.5 font-mono text-sky-700 dark:text-sky-200">ID {node.node_id}</span>
                          ) : null}
                          <span className="max-w-[150px] truncate rounded border border-line bg-bg-input px-1.5 py-0.5 font-mono" title={node.node_key}>{node.node_key}</span>
                          {node.workflow_name ? (
                            <span className="max-w-[150px] truncate rounded border border-line bg-bg-input px-1.5 py-0.5" title={node.workflow_name}>{node.workflow_name}</span>
                          ) : null}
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
                      <div className="h-full rounded-full" style={{ width: `${width}%`, background: accent }} />
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] text-ink-secondary">
	                      <span className="rounded border border-line bg-bg-input px-1.5 py-0.5"><T es={"Datos"} en={"Data"} /> {node.memory_label || "no medida"}</span>
	                      <span className="rounded border border-line bg-bg-input px-1.5 py-0.5"><T es={"Memoria obs."} en={"Obs memory"} /> {node.resource_peak_rss_label || "no medida"}</span>
	                      <span className="rounded border border-line bg-bg-input px-1.5 py-0.5"><T es={"Observaciones de CPU."} en={"CPU observations."} /> {formatResourceCpuLoad(node.resource_cpu_percent_avg) || "n/d"}</span>
                    </div>
                  </div>
                );
              })}
              {cacheNodes.length === 0 && (
                <div className="rounded-lg border border-dashed border-line px-3 py-6 text-center text-sm text-ink-muted">
                  <T es={"No hay cache activo para mostrar."} en={"There is no active cache to show."} />
                </div>
              )}
            </div>
          </section>

          <div className="grid gap-3 xl:grid-cols-[0.85fr_1.15fr]">
            <section className="overflow-hidden rounded-xl border border-line bg-bg-panel shadow-card">
              <div className="border-b border-line px-4 py-3">
                <h2 className="text-sm font-bold text-ink-primary"><T es={"Flujos con mayor cache"} en={"Flows with greater cache"} /></h2>
                <p className="text-[11px] text-ink-muted"><T es={"Ranking global para gobierno y mantenimiento."} en={"Global ranking for governance and maintenance."} /></p>
              </div>
              <div className="divide-y divide-line">
                {workflowRows.slice(0, 8).map((row, index) => {
                  const share = resourcePercent(row.total_bytes, resourceTotalBytes);
                  return (
                    <div key={row.workflow_id ?? row.workflow_name} className="px-4 py-3">
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="truncate text-sm font-semibold text-ink-primary">{row.workflow_name}</div>
                          <div className="text-[11px] text-ink-muted">
                            {row.node_count} <T es={"nodo(s) -"} en={"node(s) -"} /> {row.file_count} <T es={"archivo(s)"} en={"file(s)"} />
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="font-mono text-sm font-bold text-ink-primary">{row.total_label}</div>
                          <div className="font-mono text-[11px] text-ink-muted">#{index + 1}</div>
                        </div>
                      </div>
                      <div className="mt-2 h-2 overflow-hidden rounded-full bg-bg-hover">
                        <div className="h-full rounded-full bg-brand-500" style={{ width: `${Math.max(share, 2)}%` }} />
                      </div>
                    </div>
                  );
                })}
                {workflowRows.length === 0 && (
                  <div className="px-4 py-8 text-center text-sm text-ink-muted"><T es={"No hay flujos con cache activo."} en={"There are no flows with active cache."} /></div>
                )}
              </div>
            </section>

            <section className="overflow-hidden rounded-xl border border-line bg-bg-panel shadow-card">
              <div className="border-b border-line px-4 py-3">
                <h2 className="text-sm font-bold text-ink-primary"><T es={"Archivos cacheados más pesados"} en={"Heaviest cached files"} /></h2>
                <p className="text-[11px] text-ink-muted"><T es={"Los archivos que más presionan el espacio local."} en={"The files that put the most pressure on local space."} /></p>
              </div>
              <div className="max-h-[430px] overflow-auto">
                <table className="min-w-full divide-y divide-line text-left text-xs">
                  <thead className="sticky top-0 z-10 bg-bg-panel">
                    <tr className="text-[10px] uppercase tracking-wider text-ink-muted">
                      <th className="px-3 py-2"><T es="Archivo" en="File" /></th>
                      <th className="px-3 py-2"><T es={"Nodo"} en={"Node"} /></th>
                      <th className="px-3 py-2"><T es={"Flujo"} en={"Workflow"} /></th>
                      <th className="px-3 py-2"><T es={"Tamaño"} en={"Size"} /></th>
                      <th className="px-3 py-2"><T es={"Filas"} en={"Rows"} /></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {(data.summary.largest_files ?? []).slice(0, 12).map((item) => (
                      <tr key={item.path} className="hover:bg-bg-hover/45">
                        <td className="max-w-[320px] px-3 py-2 align-top">
                          <div className="truncate font-semibold text-ink-primary" title={item.path}>{item.name}</div>
                          <div className="mt-0.5 truncate font-mono text-[10px] text-ink-muted" title={item.relative_path}>{item.relative_path}</div>
                        </td>
                        <td className="min-w-[160px] px-3 py-2 align-top text-[11px] text-ink-secondary">
                          <div className="font-semibold text-ink-primary">{item.node_name ?? item.node_key ?? tr("sin referencia", "no reference")}</div>
                          <div className="mt-0.5 flex flex-wrap gap-1">
                            {item.node_id ? (
                              <span className="rounded border border-sky-300/35 bg-sky-500/10 px-1.5 py-0.5 font-mono text-sky-700 dark:text-sky-200">ID {item.node_id}</span>
                            ) : null}
                            {item.node_key ? (
                              <span className="rounded border border-line bg-bg-input px-1.5 py-0.5 font-mono text-ink-muted">{item.node_key}</span>
                            ) : null}
                          </div>
                        </td>
                        <td className="max-w-[180px] px-3 py-2 align-top text-[11px] text-ink-muted">
                          <div className="truncate" title={item.workflow_name ?? ""}>{item.workflow_name ?? tr("sin workflow", "no workflow")}</div>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 align-top font-mono text-[11px] font-semibold text-ink-primary">
                          {item.size_label}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 align-top font-mono text-[11px] text-ink-secondary">
                          {item.row_count == null ? "" : formatResourceNumber(item.row_count)}
                        </td>
                      </tr>
                    ))}
                    {(data.summary.largest_files ?? []).length === 0 && (
                      <tr>
                        <td colSpan={5} className="px-3 py-8 text-center text-sm text-ink-muted"><T es={"No hay archivos cacheados."} en={"There are no cached files."} /></td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        </>
      )}
    </div>
  );
}
