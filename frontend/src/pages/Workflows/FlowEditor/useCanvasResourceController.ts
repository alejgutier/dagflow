import { useEffect, useMemo, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import type { Node } from "@xyflow/react";
import { useMutation, useQuery, useQueryClient, type UseMutationResult, type UseQueryResult } from "@tanstack/react-query";
import type { LucideIcon } from "lucide-react";

import { EtlApi } from "../../../lib/api";
import { friendlyErrorMessage } from "../../../lib/errors";
import type { MessageKey } from "../../../lib/i18n";
import type { EtlCacheInventoryNode } from "../../../lib/types";
import { NODE_META } from "./nodeTypes";
import type { SfNodeData } from "./flowEditorTypes";
import {
  formatResourceBytes,
  formatResourceCpuLoad,
  knownNodeType,
  resourcePercent,
} from "./resourceFormatters";
import type { CanvasResourceNodeSummary, CanvasResourceSummary } from "./canvasResourceTypes";

type ToastApi = {
  success: (title: string, message?: string) => void;
  error: (title: string, message?: string) => void;
};

interface UseCanvasResourceControllerParams {
  workflowId: number;
  nodes: Node[];
  resourceManagerOpen: boolean;
  theme: "light" | "dark";
  t: (key: MessageKey) => string;
  toast: ToastApi;
  onCanvasResourceSummaryChange?: (summary: CanvasResourceSummary) => void;
}

export interface CanvasResourceController {
  ResourceTopIcon: LucideIcon;
  activeCacheInventoryData: ReturnType<typeof EtlApi.cacheInventory> extends Promise<infer T> ? T | undefined : never;
  cacheInventory: UseQueryResult<Awaited<ReturnType<typeof EtlApi.cacheInventory>>, Error>;
  canvasResourceSummary: CanvasResourceSummary;
  compactLegacyCache: UseMutationResult<Awaited<ReturnType<typeof EtlApi.compactLegacyCache>>, Error, "workflow" | "all", unknown>;
  deleteCacheFiles: UseMutationResult<Awaited<ReturnType<typeof EtlApi.deleteCacheFiles>>, Error, string[], unknown>;
  deleteNodeCache: UseMutationResult<Awaited<ReturnType<typeof EtlApi.deleteCacheFiles>>, Error, string, unknown>;
  legacyCacheFiles: number;
  legacyCacheLabel: string;
  nodeCachePathsByKey: Map<string, string[]>;
  resourceActiveNodeCount: number;
  resourceHasCache: boolean;
  resourceLargestFile: NonNullable<Awaited<ReturnType<typeof EtlApi.cacheInventory>>["summary"]["largest_files"]>[number] | null;
  resourceMeasuredNodeCount: number;
  resourceNodesByConsumption: CanvasResourceNodeSummary[];
  resourcePeakRssLabel: string;
  resourcePeakRssNode: CanvasResourceNodeSummary | null;
  resourceTopAccent: string;
  resourceTopCpuLabel: string;
  resourceTopCpuNode: CanvasResourceNodeSummary | null;
  resourceTopNode: CanvasResourceNodeSummary | null;
  resourceTopShare: number;
  resourceTopTypeLabel: string;
  resourceTotalBytes: number;
  selectedCacheBytes: number;
  selectedCachePaths: Set<string>;
  setSelectedCachePaths: Dispatch<SetStateAction<Set<string>>>;
}

export function useCanvasResourceController({
  workflowId,
  nodes,
  resourceManagerOpen,
  theme,
  t,
  toast,
  onCanvasResourceSummaryChange,
}: UseCanvasResourceControllerParams): CanvasResourceController {
  const qc = useQueryClient();
  const [selectedCachePaths, setSelectedCachePaths] = useState<Set<string>>(() => new Set());

  const cacheInventory = useQuery({
    queryKey: ["etl-cache-inventory", workflowId],
    queryFn: () => EtlApi.cacheInventory(workflowId),
    // A complete inventory walks every managed artifact and may take seconds on
    // large workspaces or corporate/network disks. It is diagnostic data, not
    // execution state, so only pay that cost when the user opens Resources.
    enabled: resourceManagerOpen,
    staleTime: 60_000,
    gcTime: 10 * 60_000,
    refetchOnMount: true,
    refetchOnWindowFocus: false,
    retry: 1,
  });

  const activeCacheInventoryData = cacheInventory.data;
  const legacyCacheFiles = Number(activeCacheInventoryData?.summary.legacy_frozen_files ?? 0);
  const legacyCacheLabel = activeCacheInventoryData?.summary.legacy_frozen_label ?? "0 B";
  const selectedCacheItems = useMemo(
    () =>
      (activeCacheInventoryData?.items ?? []).filter((item) => selectedCachePaths.has(item.path)),
    [activeCacheInventoryData?.items, selectedCachePaths],
  );
  const selectedCacheBytes = useMemo(
    () => selectedCacheItems.reduce((total, item) => total + Number(item.size_bytes || 0), 0),
    [selectedCacheItems],
  );
  const workflowCacheNodeByKey = useMemo(() => {
    const entries = new Map<string, EtlCacheInventoryNode>();
    for (const node of cacheInventory.data?.nodes ?? []) {
      entries.set(node.node_key, node);
    }
    return entries;
  }, [cacheInventory.data?.nodes]);
  const canvasResourceNodes = useMemo<CanvasResourceNodeSummary[]>(
    () =>
      nodes.map((node) => {
        const data = node.data as SfNodeData;
        const cached = workflowCacheNodeByKey.get(node.id);
        const sizeBytes = Number(cached?.size_bytes ?? 0);
        return {
          node_key: node.id,
          node_id: typeof data.node_id === "number" ? data.node_id : null,
          node_name: data.label,
          node_type: data.type,
          file_count: Number(cached?.file_count ?? 0),
          size_bytes: sizeBytes,
          size_label: cached?.size_label ?? formatResourceBytes(sizeBytes),
          memory_bytes: cached?.memory_bytes ?? null,
          memory_label: cached?.memory_label ?? "",
          resource_peak_rss_bytes: cached?.resource_peak_rss_bytes ?? null,
          resource_peak_rss_label: cached?.resource_peak_rss_label ?? "",
          resource_cpu_percent_avg: cached?.resource_cpu_percent_avg ?? null,
          resource_cpu_percent_peak: cached?.resource_cpu_percent_peak ?? null,
          resource_cpu_seconds: cached?.resource_cpu_seconds ?? null,
          resource_thread_cpu_seconds: cached?.resource_thread_cpu_seconds ?? null,
          resource_wall_seconds: cached?.resource_wall_seconds ?? null,
          resource_sampler: cached?.resource_sampler ?? null,
          resource_scope: cached?.resource_scope ?? null,
          largest_file: cached?.largest_file ?? null,
        };
      }),
    [nodes, workflowCacheNodeByKey],
  );
  const canvasResourceSummary = useMemo<CanvasResourceSummary>(
    () => ({
      nodeCount: nodes.length,
      cacheFileCount: Number(cacheInventory.data?.summary.total_files ?? 0),
      cacheTotalBytes: Number(cacheInventory.data?.summary.total_bytes ?? 0),
      cacheTotalLabel: cacheInventory.data?.summary.total_label ?? "0 B",
    }),
    [cacheInventory.data?.summary.total_bytes, cacheInventory.data?.summary.total_files, cacheInventory.data?.summary.total_label, nodes.length],
  );
  const nodeCachePathsByKey = useMemo(() => {
    const entries = new Map<string, Set<string>>();
    for (const item of cacheInventory.data?.items ?? []) {
      const keys = item.node_keys?.length ? item.node_keys : item.node_key ? [item.node_key] : [];
      for (const key of keys) {
        const current = entries.get(key) ?? new Set<string>();
        current.add(item.path);
        entries.set(key, current);
      }
    }
    return new Map([...entries.entries()].map(([key, paths]) => [key, [...paths]]));
  }, [cacheInventory.data?.items]);
  const resourceNodesForDisplay = useMemo(
    () => canvasResourceNodes,
    [canvasResourceNodes],
  );
  const resourceNodesWithCache = useMemo(
    () =>
      resourceNodesForDisplay.filter(
        (node) => Number(node.size_bytes || 0) > 0 || Number(node.file_count || 0) > 0,
      ),
    [resourceNodesForDisplay],
  );
  const resourceNodesByConsumption = useMemo(
    () =>
      [...resourceNodesForDisplay].sort((left, right) => {
        const sizeDelta = Number(right.size_bytes || 0) - Number(left.size_bytes || 0);
        if (sizeDelta !== 0) return sizeDelta;
        const fileDelta = Number(right.file_count || 0) - Number(left.file_count || 0);
        if (fileDelta !== 0) return fileDelta;
        return String(left.node_name || left.node_key).localeCompare(String(right.node_name || right.node_key));
      }),
    [resourceNodesForDisplay],
  );
  const resourceTotalBytes = Number(activeCacheInventoryData?.summary.total_bytes ?? 0);
  const resourceTopNode = resourceNodesByConsumption.find((node) => Number(node.size_bytes || 0) > 0) ?? null;
  const resourceHasCache = Boolean(resourceTopNode && resourceTotalBytes > 0);
  const resourceTopShare = resourceTopNode ? resourcePercent(resourceTopNode.size_bytes, resourceTotalBytes) : 0;
  const resourceLargestFile = activeCacheInventoryData?.summary.largest_files?.[0] ?? null;
  const resourceActiveNodeCount = resourceNodesWithCache.length;
  const resourcePeakRssNode = useMemo(
    () =>
      [...resourceNodesForDisplay]
        .filter((node) => Number(node.resource_peak_rss_bytes || 0) > 0)
        .sort((left, right) => Number(right.resource_peak_rss_bytes || 0) - Number(left.resource_peak_rss_bytes || 0))[0] ?? null,
    [resourceNodesForDisplay],
  );
  const resourceTopCpuNode = useMemo(
    () =>
      [...resourceNodesForDisplay]
        .filter((node) => Number(node.resource_cpu_percent_avg || 0) > 0 || Number(node.resource_cpu_percent_peak || 0) > 0)
        .sort((left, right) => {
          const avgDelta = Number(right.resource_cpu_percent_avg || 0) - Number(left.resource_cpu_percent_avg || 0);
          if (avgDelta !== 0) return avgDelta;
          return Number(right.resource_cpu_percent_peak || 0) - Number(left.resource_cpu_percent_peak || 0);
        })[0] ?? null,
    [resourceNodesForDisplay],
  );
  const resourcePeakRssLabel = resourcePeakRssNode?.resource_peak_rss_label || formatResourceBytes(resourcePeakRssNode?.resource_peak_rss_bytes) || "sin medición";
  const resourceTopCpuLabel =
    formatResourceCpuLoad(resourceTopCpuNode?.resource_cpu_percent_avg ?? resourceTopCpuNode?.resource_cpu_percent_peak) || "sin medición";
  const resourceMeasuredNodeCount = resourceNodesForDisplay.filter(
    (node) =>
      Number(node.resource_peak_rss_bytes || 0) > 0 ||
      Number(node.resource_cpu_percent_avg || 0) > 0 ||
      Number(node.resource_cpu_seconds || 0) > 0,
  ).length;
  const resourceTopNodeType = knownNodeType(resourceTopNode?.node_type);
  const resourceTopMeta = resourceTopNodeType ? NODE_META[resourceTopNodeType] : NODE_META.python_project;
  const ResourceTopIcon = resourceTopMeta.icon;
  const resourceTopAccent = theme === "dark" ? resourceTopMeta.darkColor : resourceTopMeta.color;
  const resourceTopTypeLabel = resourceTopNodeType ? t(resourceTopMeta.labelKey) : "Nodo";

  useEffect(() => {
    onCanvasResourceSummaryChange?.(canvasResourceSummary);
  }, [canvasResourceSummary, onCanvasResourceSummaryChange]);

  const invalidateResourceQueries = () => {
    qc.invalidateQueries({ queryKey: ["etl-cache-inventory", workflowId] });
    qc.invalidateQueries({ queryKey: ["etl-cache-inventory", "all"] });
    qc.invalidateQueries({ queryKey: ["etl-runtime-states", workflowId] });
    qc.invalidateQueries({ queryKey: ["dashboard-bootstrap"] });
  };

  const deleteCacheFiles = useMutation<Awaited<ReturnType<typeof EtlApi.deleteCacheFiles>>, Error, string[]>({
    mutationFn: (paths: string[]) => EtlApi.deleteCacheFiles(workflowId, paths, { delete_xcom_rows: true }),
    onSuccess: (result) => {
      setSelectedCachePaths(new Set());
      invalidateResourceQueries();
      toast.success("Cache actualizado", `${result.deleted_files} archivo(s), ${result.deleted_label} liberados`);
    },
    onError: (error: unknown) => {
      toast.error("No se pudo limpiar cache", friendlyErrorMessage(error, "Revisa permisos y vuelve a intentar."));
    },
  });
  const deleteNodeCache = useMutation<Awaited<ReturnType<typeof EtlApi.deleteCacheFiles>>, Error, string>({
    mutationFn: (nodeKey: string) => {
      const paths = nodeCachePathsByKey.get(nodeKey) ?? [];
      if (paths.length === 0) {
        throw new Error("Este nodo no tiene archivos de cache administrado para eliminar.");
      }
      return EtlApi.deleteCacheFiles(workflowId, paths, { delete_xcom_rows: true });
    },
    onSuccess: (result) => {
      setSelectedCachePaths((current) => {
        if (current.size === 0) return current;
        const deleted = new Set(result.deleted_paths ?? []);
        if (deleted.size === 0) return current;
        const next = new Set(current);
        deleted.forEach((path) => next.delete(path));
        return next;
      });
      invalidateResourceQueries();
      toast.success("Cache del nodo eliminado", `${result.deleted_files} archivo(s), ${result.deleted_label} liberados`);
    },
    onError: (error: unknown) => {
      toast.error("No se pudo limpiar el nodo", friendlyErrorMessage(error, "Revisa permisos y vuelve a intentar."));
    },
  });
  const compactLegacyCache = useMutation<Awaited<ReturnType<typeof EtlApi.compactLegacyCache>>, Error, "workflow" | "all">({
    mutationFn: (scope: "workflow" | "all") => EtlApi.compactLegacyCache(scope === "workflow" ? workflowId : null),
    onSuccess: (result) => {
      setSelectedCachePaths(new Set());
      invalidateResourceQueries();
      toast.success(
        "Cache compactado",
        `${result.xcoms_rewritten} referencia(s), ${result.deleted_files} archivo(s), ${result.deleted_label} liberados`,
      );
    },
    onError: (error: unknown) => {
      toast.error("No se pudo compactar cache", friendlyErrorMessage(error, "Revisa permisos y vuelve a intentar."));
    },
  });

  return {
    ResourceTopIcon,
    activeCacheInventoryData,
    cacheInventory,
    canvasResourceSummary,
    compactLegacyCache,
    deleteCacheFiles,
    deleteNodeCache,
    legacyCacheFiles,
    legacyCacheLabel,
    nodeCachePathsByKey,
    resourceActiveNodeCount,
    resourceHasCache,
    resourceLargestFile,
    resourceMeasuredNodeCount,
    resourceNodesByConsumption,
    resourcePeakRssLabel,
    resourcePeakRssNode,
    resourceTopAccent,
    resourceTopCpuLabel,
    resourceTopCpuNode,
    resourceTopNode,
    resourceTopShare,
    resourceTopTypeLabel,
    resourceTotalBytes,
    selectedCacheBytes,
    selectedCachePaths,
    setSelectedCachePaths,
  };
}
