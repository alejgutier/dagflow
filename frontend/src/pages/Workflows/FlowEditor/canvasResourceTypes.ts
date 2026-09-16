import type { EtlCacheInventoryItem, NodeType } from "../../../lib/types";

export interface CanvasResourceSummary {
  nodeCount: number;
  cacheFileCount: number;
  cacheTotalBytes: number;
  cacheTotalLabel: string;
}

export interface CanvasResourceNodeSummary {
  workflow_id?: number | null;
  workflow_name?: string | null;
  node_key: string;
  node_id?: number | null;
  node_name: string;
  node_type?: NodeType | string | null;
  file_count: number;
  size_bytes: number;
  size_label: string;
  memory_bytes?: number | null;
  memory_label?: string;
  resource_peak_rss_bytes?: number | null;
  resource_peak_rss_label?: string;
  resource_cpu_percent_avg?: number | null;
  resource_cpu_percent_peak?: number | null;
  resource_cpu_seconds?: number | null;
  resource_thread_cpu_seconds?: number | null;
  resource_wall_seconds?: number | null;
  resource_sampler?: string | null;
  resource_scope?: string | null;
  largest_file?: EtlCacheInventoryItem | null;
}
