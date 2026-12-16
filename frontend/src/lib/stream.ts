import type {
  Execution,
  ExecutionLog,
  NodeExecution,
  WorkflowGraphEvent,
} from "./types";
import { desktopStreamToken } from "./desktopAccess";

export interface StreamHandlers {
  onLog?: (log: ExecutionLog) => void;
  onNode?: (node: NodeExecution) => void;
  onStatus?: (
    s: Pick<
      Execution,
      | "status"
      | "state_version"
      | "state_changed_at"
      | "started_at"
      | "finished_at"
      | "error_message"
    >,
  ) => void;
  onEnd?: () => void;
  onError?: (e: Event) => void;
}

/** Minimal EventSource-compatible surface used by the UI. */
export interface StreamConnection {
  onopen: ((event: Event) => void) | null;
  close: () => void;
}

type SharedStreamMessage =
  | { kind: "open" }
  | { kind: "event"; event: string; payload: unknown }
  | { kind: "error" }
  | { kind: "end" }
  | { kind: "probe" };

interface SharedStreamOptions {
  key: string;
  url: string;
  events: string[];
  onEvent: (event: string, payload: unknown) => void;
  onError?: (event: Event) => void;
  onEnd?: () => void;
}

/**
 * Elects one SSE owner across browser tabs and fans its events out through a
 * BroadcastChannel. The execution engine remains the source of truth; this
 * only removes duplicate browser connections and duplicate JSON parsing.
 */
function openSharedStream(options: SharedStreamOptions): StreamConnection {
  let closed = false;
  let opened = false;
  let openHandler: ((event: Event) => void) | null = null;
  let source: EventSource | null = null;
  let leader = false;
  let releaseLeadership: (() => void) | null = null;
  let electionTimer: number | null = null;

  const desktopToken = desktopStreamToken();
  const connectionUrl = desktopToken
    ? `${options.url}${options.url.includes("?") ? "&" : "?"}desktop_stream=${desktopToken}`
    : options.url;
  const canCoordinate =
    !desktopToken &&
    typeof BroadcastChannel !== "undefined" &&
    typeof navigator !== "undefined" &&
    Boolean(navigator.locks);
  const channel = canCoordinate
    ? new BroadcastChannel(`dagflow:stream:${options.key}`)
    : null;

  const notifyOpen = () => {
    opened = true;
    openHandler?.(new Event("open"));
  };
  const notifyError = () => options.onError?.(new Event("error"));

  const publish = (message: SharedStreamMessage) => {
    try {
      channel?.postMessage(message);
    } catch {
      // A closed tab must never affect the authoritative runtime stream.
    }
  };

  const stopLeader = () => {
    source?.close();
    source = null;
    leader = false;
    const release = releaseLeadership;
    releaseLeadership = null;
    release?.();
  };

  const becomeLeader = () => {
    if (closed || source) return;
    leader = true;
    source = new EventSource(connectionUrl);
    source.onopen = () => {
      if (closed) return;
      notifyOpen();
      publish({ kind: "open" });
    };
    for (const eventName of options.events) {
      source.addEventListener(eventName, (rawEvent) => {
        if (closed) return;
        try {
          const payload = JSON.parse((rawEvent as MessageEvent).data) as unknown;
          options.onEvent(eventName, payload);
          publish({ kind: "event", event: eventName, payload });
        } catch {
          // Ignore malformed/partial frames; the next state-versioned event
          // or terminal reconciliation repairs the projection.
        }
      });
    }
    source.addEventListener("end", () => {
      if (closed) return;
      options.onEnd?.();
      publish({ kind: "end" });
      closed = true;
      stopLeader();
      channel?.close();
    });
    source.onerror = () => {
      if (closed) return;
      notifyError();
      publish({ kind: "error" });
      // EventSource owns reconnect/backoff while this tab owns the lock.
    };
  };

  const scheduleElection = () => {
    if (closed || leader || !channel || electionTimer !== null) return;
    electionTimer = window.setTimeout(() => {
      electionTimer = null;
      void electLeader();
    }, 1_200);
  };

  const electLeader = async () => {
    if (closed || leader || !channel) return;
    try {
      await navigator.locks.request(
        `dagflow:stream-owner:${options.key}`,
        { ifAvailable: true },
        async (lock) => {
          if (!lock || closed) return;
          becomeLeader();
          await new Promise<void>((resolve) => {
            releaseLeadership = resolve;
          });
        },
      );
    } catch {
      // Browser policy/privacy modes can disable Web Locks at runtime.
    }
    scheduleElection();
  };

  if (channel) {
    channel.onmessage = (event: MessageEvent<SharedStreamMessage>) => {
      if (closed) return;
      const message = event.data;
      if (!message || typeof message !== "object") return;
      if (message.kind === "probe") {
        if (leader && opened) publish({ kind: "open" });
        return;
      }
      if (leader) return;
      if (message.kind === "open") {
        notifyOpen();
      } else if (message.kind === "event") {
        options.onEvent(message.event, message.payload);
      } else if (message.kind === "error") {
        notifyError();
      } else if (message.kind === "end") {
        options.onEnd?.();
        connection.close();
      }
    };
    publish({ kind: "probe" });
    void electLeader();
  } else {
    // Safe fallback for old browsers/test environments: preserve the previous
    // direct EventSource behaviour without cross-tab coordination.
    becomeLeader();
  }

  const connection: StreamConnection = {
    get onopen() {
      return openHandler;
    },
    set onopen(handler) {
      openHandler = handler;
      if (opened && handler) queueMicrotask(() => handler(new Event("open")));
    },
    close() {
      if (closed) return;
      closed = true;
      if (electionTimer !== null) window.clearTimeout(electionTimer);
      electionTimer = null;
      stopLeader();
      channel?.close();
    },
  };
  return connection;
}

export function openExecutionStream(
  executionId: number,
  handlers: StreamHandlers,
  afterId?: number,
  { includeLogs = true }: { includeLogs?: boolean } = {},
): StreamConnection {
  const params = new URLSearchParams();
  if (afterId !== undefined) params.set("after_id", String(afterId));
  if (!includeLogs) params.set("include_logs", "false");
  const queryString = params.toString();
  const query = queryString ? `?${queryString}` : "";
  return openSharedStream({
    key: `execution:${executionId}${afterId === undefined ? "" : `:after:${afterId}`}${includeLogs ? "" : ":state"}`,
    url: `/api/executions/${executionId}/stream${query}`,
    events: includeLogs ? ["log", "node", "status"] : ["node", "status"],
    onEvent: (event, payload) => {
      if (event === "log") handlers.onLog?.(payload as ExecutionLog);
      else if (event === "node") handlers.onNode?.(payload as NodeExecution);
      else if (event === "status") handlers.onStatus?.(payload as Parameters<NonNullable<StreamHandlers["onStatus"]>>[0]);
    },
    onEnd: handlers.onEnd,
    onError: handlers.onError,
  });
}

export function openWorkflowGraphStream(
  workflowId: number,
  handlers: {
    onGraph?: (event: WorkflowGraphEvent) => void;
    onError?: (e: Event) => void;
  },
): StreamConnection {
  return openSharedStream({
    key: `workflow-graph:${workflowId}`,
    url: `/api/workflows/${workflowId}/presence/graph-stream`,
    events: ["graph"],
    onEvent: (_event, payload) => handlers.onGraph?.(payload as WorkflowGraphEvent),
    onError: handlers.onError,
  });
}
