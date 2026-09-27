import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import type { Node } from "@xyflow/react";

import { useToast } from "../../../components/Toast";
import { EtlApi } from "../../../lib/api";
import { friendlyErrorMessage } from "../../../lib/errors";
import type { EtlPreview } from "../../../lib/types";
import type { SfNodeData } from "./flowEditorTypes";
import { isDatasetProducerNodeType } from "./flowRuntimeState";
import type { PreviewColumnFilters, PreviewSort } from "./previewTable";
import type { EtlPreviewModalContext } from "./components/EtlPreviewModal";

export type EtlPreviewPathKey = "output_path" | "report_path" | null;
const ETL_PREVIEW_COLUMN_PAGE_SIZE = 40;

interface UseEtlPreviewControllerParams {
  workflowId: number;
  nodes: Node[];
  pageSize: number;
}

function etlPreviewErrorMessage(error: unknown): string {
  const fallback = friendlyErrorMessage(error, "No se pudo previsualizar el nodo ETL.");
  const status = (error as any)?.response?.status;
  if (status === 405 || status === 404) {
    return `${fallback} Verifica que el backend esté reiniciado y tenga registrado /api/etl/preview.`;
  }
  if (status === 422 && /No table preview found|No previewable path found|No report found/i.test(fallback)) {
    return `${fallback} Ejecuta el nodo y confirma que terminó en OK para generar una salida vigente.`;
  }
  if (/Could not preview ETL file|Could not inspect ETL schema/i.test(fallback)) {
    return `${fallback} Revisa que el archivo exista, que sea legible y que corresponda a la salida actual del nodo.`;
  }
  return fallback;
}

function etlPreviewFormatLabel(format: string): string {
  if (format === "json") return "Reporte";
  if (format === "parquet") return "Tabla";
  if (format === "csv") return "CSV";
  if (format === "excel") return "Excel";
  return format || "Datos";
}

function etlPreviewSourceLabel(source: string): string {
  if (source.startsWith("xcom.")) return "Cache del flujo";
  if (source === "config.path") return "Archivo configurado";
  if (source === "config.input_path") return "Dataset configurado";
  if (source === "config.output_path") return "Salida configurada";
  if (source === "config.left_path") return "Dataset izquierdo";
  if (source === "config.expected_path") return "Dataset esperado";
  return source || "Datos";
}

export function useEtlPreviewController({
  workflowId,
  nodes,
  pageSize,
}: UseEtlPreviewControllerParams) {
  const toast = useToast();
  const [nodeId, setNodeId] = useState<string | null>(null);
  const [pathKey, setPathKey] = useState<EtlPreviewPathKey>(null);
  const [preview, setPreview] = useState<EtlPreview | null>(null);
  const [sort, setSort] = useState<PreviewSort>(null);
  const [offset, setOffset] = useState(0);
  const [columnOffset, setColumnOffset] = useState(0);
  const [globalFilter, setGlobalFilter] = useState("");
  const [columnFilters, setColumnFilters] = useState<PreviewColumnFilters>({});
  const [profileEnabled, setProfileEnabled] = useState(false);
  const previewAbortRef = useRef<AbortController | null>(null);

  const resetInteractiveState = useCallback(() => {
    setPreview(null);
    setSort(null);
    setOffset(0);
    setColumnOffset(0);
    setGlobalFilter("");
    setColumnFilters({});
  }, []);

  const close = useCallback(() => {
    previewAbortRef.current?.abort();
    previewAbortRef.current = null;
    setNodeId(null);
    setPathKey(null);
    setProfileEnabled(false);
    resetInteractiveState();
  }, [resetInteractiveState]);

  useEffect(() => {
    if (nodeId && !nodes.some((node) => node.id === nodeId)) {
      close();
    }
  }, [close, nodeId, nodes]);

  const open = useCallback(
    (nextNodeId: string, nextPathKey: EtlPreviewPathKey = null) => {
      const node = nodes.find((item) => item.id === nextNodeId);
      const data = node?.data as SfNodeData | undefined;
      if (!node || !data || !isDatasetProducerNodeType(data.type)) return false;
      previewAbortRef.current?.abort();
      resetInteractiveState();
      setProfileEnabled(false);
      setPathKey(nextPathKey);
      setNodeId(nextNodeId);
      return true;
    },
    [nodes, resetInteractiveState],
  );

  const loadPreview = useMutation({
    mutationFn: async ({
      targetNodeId,
      targetPathKey,
      controller,
    }: {
      targetNodeId: string;
      targetPathKey: EtlPreviewPathKey;
      controller: AbortController;
    }) => {
      const node = nodes.find((item) => item.id === targetNodeId);
      const data = node?.data as SfNodeData | undefined;
      if (!node || !data || !isDatasetProducerNodeType(data.type)) {
        throw new Error("El nodo seleccionado no expone un dataset para previsualizar.");
      }
      return EtlApi.preview({
        workflow_id: workflowId,
        node_key: node.id,
        node_type: data.type,
        config: data.config ?? {},
        limit: pageSize,
        offset,
        filters: columnFilters,
        global_filter: globalFilter,
        sort,
        include_profile: profileEnabled,
        // Exact counts force a complete scan for CSV and filtered datasets.
        // The initial preview must remain a bounded sample; users explicitly
        // opt into the full scan through the profile control.
        include_filtered_count: profileEnabled,
        column_offset: columnOffset,
        column_limit: ETL_PREVIEW_COLUMN_PAGE_SIZE,
        path_key: targetPathKey ?? undefined,
      }, { signal: controller.signal });
    },
    onSuccess: (nextPreview, request) => {
      if (request.controller.signal.aborted) return;
      setPreview(nextPreview);
    },
    onError: (error: any, request) => {
      if (request.controller.signal.aborted || error?.code === "ERR_CANCELED") return;
      setPreview(null);
      toast.error("No se pudo previsualizar", etlPreviewErrorMessage(error));
    },
    onSettled: (_data, _error, request) => {
      if (previewAbortRef.current === request.controller) {
        previewAbortRef.current = null;
      }
    },
  });

  useEffect(() => {
    if (!nodeId) return undefined;
    const hasInteractivePreviewControls =
      globalFilter.trim().length > 0 ||
      Object.values(columnFilters).some((value) => value.trim().length > 0) ||
      Boolean(sort);
    previewAbortRef.current?.abort();
    const controller = new AbortController();
    previewAbortRef.current = controller;
    const handle = window.setTimeout(() => {
      loadPreview.mutate({ targetNodeId: nodeId, targetPathKey: pathKey, controller });
    }, hasInteractivePreviewControls ? 220 : 0);
    return () => {
      window.clearTimeout(handle);
      controller.abort();
    };
  }, [
    columnOffset,
    columnFilters,
    globalFilter,
    nodeId,
    offset,
    pageSize,
    pathKey,
    profileEnabled,
    sort?.column,
    sort?.direction,
  ]);

  const activeNode = useMemo(() => nodes.find((node) => node.id === nodeId) ?? null, [nodeId, nodes]);

  const inspectQualityResults = useCallback((filters: PreviewColumnFilters) => {
    if (!nodeId) return;
    previewAbortRef.current?.abort();
    setPreview(null);
    setSort(null);
    setOffset(0);
    setColumnOffset(0);
    setGlobalFilter("");
    setColumnFilters(filters);
    setPathKey("output_path");
  }, [nodeId]);

  const modalContext = useMemo<EtlPreviewModalContext>(() => ({
    reportNavigation: (activeNode?.data as SfNodeData | undefined)?.type === "data_quality_lz" && nodeId ? {
      active: pathKey === "report_path", onReport: () => open(nodeId, "report_path"), onTable: () => open(nodeId, "output_path"),
    } : undefined,
    onInspectQualityResults: inspectQualityResults,
    columnFilters,
    columnOffset,
    errorMessage: loadPreview.isError ? etlPreviewErrorMessage(loadPreview.error) : "",
    formatLabel: etlPreviewFormatLabel,
    globalFilter,
    isError: loadPreview.isError,
    isPending: loadPreview.isPending,
    nodeLabel: String((activeNode?.data as SfNodeData | undefined)?.label ?? "Backtesting del modelo"),
    offset: preview?.offset ?? offset,
    open: Boolean(nodeId),
    pageSize,
    preview,
    profileEnabled,
    refreshDisabled: !nodeId || loadPreview.isPending,
    sourceLabel: etlPreviewSourceLabel,
    sort,
    title: `${pathKey === "report_path" ? "Reporte" : "Previsualizar"} · ${(activeNode?.data as SfNodeData | undefined)?.label ?? "ETL"}`,
    onClear: () => {
      setGlobalFilter("");
      setColumnFilters({});
    },
    onClose: close,
    onColumnFiltersChange: setColumnFilters,
    onColumnPage: setColumnOffset,
    onGlobalFilterChange: setGlobalFilter,
    onPage: setOffset,
    onProfileToggle: setProfileEnabled,
    onRefresh: () => {
      if (!nodeId) return;
      previewAbortRef.current?.abort();
      const controller = new AbortController();
      previewAbortRef.current = controller;
      loadPreview.mutate({ targetNodeId: nodeId, targetPathKey: pathKey, controller });
    },
    onSort: setSort,
  }), [
    activeNode?.data,
    open,
    close,
    columnFilters,
    columnOffset,
    globalFilter,
    inspectQualityResults,
    loadPreview,
    nodeId,
    offset,
    pageSize,
    pathKey,
    preview,
    profileEnabled,
    sort,
  ]);

  return {
    close,
    modalContext,
    nodeId,
    open,
    resetInteractiveState,
  };
}
