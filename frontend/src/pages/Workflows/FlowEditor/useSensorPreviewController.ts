import { useCallback, useEffect, useMemo, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import type { Node } from "@xyflow/react";

import { useToast } from "../../../components/Toast";
import { ExecutionsApi } from "../../../lib/api";
import { friendlyErrorMessage } from "../../../lib/errors";
import type { ExecutionDetail, NodeExecution, NodeXCom } from "../../../lib/types";
import type { SfNodeData } from "./flowEditorTypes";
import {
  SENSOR_PREVIEW_HISTORY_LIMIT,
  buildSensorPreviewRow,
  sensorPreviewConditionLabel,
  sensorPreviewDate,
  sensorPreviewDuration,
  sensorPreviewStatusClass,
  timestampMs,
} from "./executionState";
import type { SensorPreviewModalContext } from "./components/SensorPreviewModal";

interface UseSensorPreviewControllerParams {
  workflowId: number;
  nodes: Node[];
}

export function useSensorPreviewController({
  workflowId,
  nodes,
}: UseSensorPreviewControllerParams) {
  const toast = useToast();
  const [nodeId, setNodeId] = useState<string | null>(null);

  const loadPreview = useMutation({
    mutationFn: async (targetNodeId: string) => {
      const node = nodes.find((item) => item.id === targetNodeId);
      const data = node?.data as SfNodeData | undefined;
      if (!node || data?.type !== "sensor") {
        throw new Error("El nodo seleccionado no es un Sensor.");
      }
      const executions = await ExecutionsApi.list(workflowId, SENSOR_PREVIEW_HISTORY_LIMIT);
      const detailResults = await Promise.allSettled(
        executions.map((execution) => ExecutionsApi.get(execution.id)),
      );
      const details = detailResults
        .filter((item): item is PromiseFulfilledResult<ExecutionDetail> => item.status === "fulfilled")
        .map((item) => item.value);
      const sensorDetails = details
        .map((detail) => ({
          detail,
          nodeExecution: detail.node_executions.find((item) => item.node_key === targetNodeId) ?? null,
        }))
        .filter((item): item is { detail: ExecutionDetail; nodeExecution: NodeExecution } => Boolean(item.nodeExecution));
      const rows = await Promise.all(
        sensorDetails.map(async ({ detail, nodeExecution }) => {
          const xcoms = await ExecutionsApi.xcoms(detail.id, targetNodeId).catch(() => [] as NodeXCom[]);
          return buildSensorPreviewRow(detail, nodeExecution, xcoms);
        }),
      );
      return rows.sort((left, right) => {
        const leftTime = timestampMs(left.executedAt) ?? 0;
        const rightTime = timestampMs(right.executedAt) ?? 0;
        return rightTime - leftTime || right.executionId - left.executionId;
      });
    },
    onError: (error: any) => {
      toast.error(
        "No se pudo previsualizar el Sensor",
        friendlyErrorMessage(error, "No se pudo cargar el historial del sensor."),
      );
    },
  });

  const close = useCallback(() => {
    setNodeId(null);
    loadPreview.reset();
  }, [loadPreview]);

  const open = useCallback(
    (nextNodeId: string) => {
      const node = nodes.find((item) => item.id === nextNodeId);
      const data = node?.data as SfNodeData | undefined;
      if (!node || data?.type !== "sensor") return false;
      setNodeId(nextNodeId);
      return true;
    },
    [nodes],
  );

  useEffect(() => {
    if (nodeId && !nodes.some((node) => node.id === nodeId)) {
      close();
    }
  }, [close, nodeId, nodes]);

  useEffect(() => {
    if (!nodeId) return;
    loadPreview.reset();
    loadPreview.mutate(nodeId);
  }, [nodeId]);

  const activeNode = useMemo(() => nodes.find((node) => node.id === nodeId) ?? null, [nodeId, nodes]);
  const rows = loadPreview.data ?? [];
  const conditionMetCount = rows.filter((row) => row.matched === true).length;
  const waitingCount = rows.filter((row) =>
    ["waiting", "paused"].includes(String(row.sensorState || "").toLowerCase()),
  ).length;

  const modalContext = useMemo<SensorPreviewModalContext>(() => ({
    conditionMetCount,
    error: loadPreview.error,
    historyLimit: SENSOR_PREVIEW_HISTORY_LIMIT,
    isError: loadPreview.isError,
    isPending: loadPreview.isPending,
    open: Boolean(nodeId),
    refreshDisabled: !nodeId || loadPreview.isPending,
    rows,
    title: `Previsualizar Sensor · ${(activeNode?.data as SfNodeData | undefined)?.label ?? "Sensor"}`,
    waitingCount,
    formatCondition: sensorPreviewConditionLabel,
    formatDate: sensorPreviewDate,
    formatDuration: sensorPreviewDuration,
    statusClassName: sensorPreviewStatusClass,
    onClose: close,
    onRefresh: () => {
      if (nodeId) loadPreview.mutate(nodeId);
    },
  }), [
    activeNode?.data,
    close,
    conditionMetCount,
    loadPreview,
    nodeId,
    rows,
    waitingCount,
  ]);

  return {
    close,
    modalContext,
    nodeId,
    open,
  };
}
