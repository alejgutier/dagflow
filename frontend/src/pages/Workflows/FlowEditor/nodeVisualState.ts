import type { ExecutionStatus, NodeVisualStatus } from "../../../lib/types";
import type { MessageKey } from "../../../lib/i18n";

export type NodePresentationState =
  | "pending"
  | "queued"
  | "running"
  | "retry"
  | "success"
  | "failed"
  | "cancelled"
  | "paused"
  | "skipped"
  | "waiting"
  | "checking";

export interface NodePresentation {
  state: NodePresentationState;
  labelKey: MessageKey;
  color: string;
  softColor: string;
  textColor: string;
  active: boolean;
  terminal: boolean;
}

const PROGRESS_DARK_INK = "#0f172a";
const PROGRESS_LIGHT_INK = "#ffffff";

function relativeLuminance(hexColor: string): number | null {
  const normalized = hexColor.trim().replace(/^#/, "");
  if (!/^[0-9a-f]{6}$/i.test(normalized)) return null;
  const channels = normalized.match(/.{2}/g)?.map((value) => parseInt(value, 16) / 255);
  if (!channels || channels.length !== 3) return null;
  const [red, green, blue] = channels.map((channel) =>
    channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
  );
  return red * 0.2126 + green * 0.7152 + blue * 0.0722;
}

function contrastRatio(firstColor: string, secondColor: string): number {
  const first = relativeLuminance(firstColor);
  const second = relativeLuminance(secondColor);
  if (first === null || second === null) return 0;
  const brightest = Math.max(first, second);
  const darkest = Math.min(first, second);
  return (brightest + 0.05) / (darkest + 0.05);
}

/** Chooses the most legible progress-bar ink instead of assuming white is always safer. */
export function progressTextColorFor(backgroundColor: string): string {
  const darkContrast = contrastRatio(backgroundColor, PROGRESS_DARK_INK);
  const lightContrast = contrastRatio(backgroundColor, PROGRESS_LIGHT_INK);
  if (darkContrast === 0 && lightContrast === 0) return PROGRESS_DARK_INK;
  return darkContrast >= lightContrast ? PROGRESS_DARK_INK : PROGRESS_LIGHT_INK;
}

const NODE_PRESENTATIONS: Record<NodePresentationState, Omit<NodePresentation, "state">> = {
  pending: {
    labelKey: "status.pending",
    color: "#8493a9",
    softColor: "rgba(132, 147, 169, 0.12)",
    textColor: "#5e718b",
    active: false,
    terminal: false,
  },
  queued: {
    labelKey: "status.queued",
    color: "#8493a9",
    softColor: "rgba(132, 147, 169, 0.12)",
    textColor: "#5e718b",
    active: true,
    terminal: false,
  },
  running: {
    labelKey: "status.running",
    color: "#d58945",
    softColor: "rgba(213, 137, 69, 0.13)",
    textColor: "#9a4f12",
    active: true,
    terminal: false,
  },
  retry: {
    labelKey: "status.retry",
    color: "#e2ad47",
    softColor: "rgba(226, 173, 71, 0.14)",
    textColor: "#8b5d12",
    active: true,
    terminal: false,
  },
  success: {
    labelKey: "status.success",
    color: "#2fc985",
    softColor: "rgba(47, 201, 133, 0.12)",
    textColor: "#16734d",
    active: false,
    terminal: true,
  },
  failed: {
    labelKey: "status.failed",
    color: "#ef6574",
    softColor: "rgba(239, 101, 116, 0.12)",
    textColor: "#a62d3e",
    active: false,
    terminal: true,
  },
  cancelled: {
    labelKey: "status.cancelled",
    color: "#5e718b",
    softColor: "rgba(94, 113, 139, 0.12)",
    textColor: "#40536e",
    active: false,
    terminal: true,
  },
  paused: {
    labelKey: "status.paused",
    color: "#8493a9",
    softColor: "rgba(132, 147, 169, 0.12)",
    textColor: "#5e718b",
    active: false,
    terminal: false,
  },
  skipped: {
    labelKey: "status.skipped",
    color: "#8493a9",
    softColor: "rgba(132, 147, 169, 0.12)",
    textColor: "#5e718b",
    active: false,
    terminal: true,
  },
  waiting: {
    labelKey: "status.waiting",
    color: "#8493a9",
    softColor: "rgba(132, 147, 169, 0.12)",
    textColor: "#5e718b",
    active: true,
    terminal: false,
  },
  checking: {
    labelKey: "status.checking",
    color: "#d58945",
    softColor: "rgba(213, 137, 69, 0.13)",
    textColor: "#9a4f12",
    active: true,
    terminal: false,
  },
};

function normalizedVisualStatus(
  executionStatus?: ExecutionStatus | null,
  visualStatus?: NodeVisualStatus | string | null,
): NodePresentationState {
  const status = String(visualStatus ?? executionStatus ?? "pending").trim().toLowerCase();
  if (status === "condition_met") return "success";
  if (
    status === "queued" ||
    status === "running" ||
    status === "success" ||
    status === "failed" ||
    status === "cancelled" ||
    status === "paused" ||
    status === "skipped" ||
    status === "waiting" ||
    status === "checking"
  ) {
    return status;
  }
  return "pending";
}

export function nodePresentationFor(
  executionStatus?: ExecutionStatus | null,
  visualStatus?: NodeVisualStatus | string | null,
  attempt = 0,
  inLoopIteration = false,
): NodePresentation {
  const normalized = normalizedVisualStatus(executionStatus, visualStatus);
  const state =
    !inLoopIteration && attempt > 1 && (normalized === "pending" || normalized === "queued" || normalized === "running")
      ? "retry"
      : normalized;
  return { state, ...NODE_PRESENTATIONS[state] };
}

export function nodeStateIsTerminal(status?: ExecutionStatus | NodeVisualStatus | string | null): boolean {
  return nodePresentationFor(status as ExecutionStatus | undefined, status).terminal;
}

/** Preparing is a client handoff phase, never an alias for durable pending. */
export function nodeShouldShowPreparing(
  preparing: boolean | undefined,
  status?: ExecutionStatus | NodeVisualStatus | string | null,
): boolean {
  if (preparing !== true) return false;
  const normalized = String(status ?? "pending").trim().toLowerCase();
  return normalized === "pending" || normalized === "queued";
}
