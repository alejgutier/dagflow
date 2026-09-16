import { useInfiniteQuery } from "@tanstack/react-query";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock3,
  Database,
  RotateCcw,
  ShieldCheck,
  XCircle,
} from "lucide-react";

import { ExecutionsApi } from "../../lib/api";
import { friendlyErrorMessage } from "../../lib/errors";
import { useLanguage } from "../../lib/i18n";
import { isTunneledAccess, pollInterval } from "../../lib/networkProfile";
import type {
  PythonOperationDecision,
  PythonOperationRecoveryAction,
} from "../../lib/types";

type PythonOperationMapProps = {
  executionId: number;
  nodeKey: string;
  live?: boolean;
  embedded?: boolean;
};

const PAGE_SIZE = 100;

const ACTION_STYLE: Record<PythonOperationRecoveryAction, string> = {
  preserve: "border-emerald-500/35 bg-emerald-500/10 text-emerald-300",
  rerun: "border-sky-500/35 bg-sky-500/10 text-sky-300",
  block: "border-rose-500/35 bg-rose-500/10 text-rose-300",
  running: "border-amber-500/35 bg-amber-500/10 text-amber-300",
};

function durationLabel(value: number | null, tr: (es: string, en: string) => string) {
  if (value === null || value < 0) return "—";
  if (value < 1000) return `${value} ms`;
  const seconds = value / 1000;
  if (seconds < 60) return `${seconds.toFixed(seconds >= 10 ? 0 : 1)} s`;
  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds % 60);
  return `${minutes} min ${rest} s`;
}

function actionMeta(action: PythonOperationRecoveryAction, tr: (es: string, en: string) => string) {
  switch (action) {
    case "preserve":
      return { label: tr("Se conserva", "Preserved"), icon: CheckCircle2 };
    case "rerun":
      return { label: tr("Se ejecuta", "Runs again"), icon: RotateCcw };
    case "block":
      return { label: tr("Requiere revisión", "Needs review"), icon: XCircle };
    case "running":
      return { label: tr("En curso", "In progress"), icon: Activity };
  }
}

function effectLabel(effect: PythonOperationDecision["effect"], tr: (es: string, en: string) => string) {
  switch (effect) {
    case "read":
      return tr("Lectura", "Read");
    case "write":
      return tr("Escritura", "Write");
    case "external":
      return tr("Efecto externo", "External effect");
    default:
      return tr("Efecto no declarado", "Undeclared effect");
  }
}

function decisionReason(operation: PythonOperationDecision, tr: (es: string, en: string) => string) {
  const reasons: Record<string, [string, string]> = {
    contract_missing: [
      "El proyecto no confirmó checkpoints para todas sus escrituras.",
      "The project did not confirm checkpoints for every write.",
    ],
    operation_running: ["La minioperación está en curso.", "The internal operation is in progress."],
    operation_not_started: [
      "Estaba declarada, pero el proceso falló antes de iniciarla.",
      "It was declared, but the process failed before starting it.",
    ],
    read_result_not_persisted: [
      "La lectura terminó, pero su resultado vivía en memoria y debe calcularse otra vez.",
      "The read finished, but its result lived in memory and must be calculated again.",
    ],
    read_safe_to_repeat: [
      "La lectura puede repetirse sin duplicar efectos externos.",
      "The read can run again without duplicating external effects.",
    ],
    effect_outcome_uncertain: [
      "No se pudo confirmar si el efecto terminó; Dagflow bloqueó su repetición.",
      "Dagflow could not confirm whether the effect completed, so it blocked repetition.",
    ],
    confirmed_effect_preserved: [
      "El efecto quedó confirmado y no se repetirá.",
      "The effect was confirmed and will not run again.",
    ],
    idempotency_not_verifiable: [
      "El efecto terminó, pero no tiene una protección verificable contra duplicados.",
      "The effect finished, but it has no verifiable duplicate protection.",
    ],
    unsupported_operation_state: [
      "Este estado no permite una recuperación automática segura.",
      "This state does not allow safe automatic recovery.",
    ],
  };
  const translated = reasons[operation.reason_code];
  return translated ? tr(...translated) : operation.reason;
}

export function PythonOperationMap({
  executionId,
  nodeKey,
  live = false,
  embedded = false,
}: PythonOperationMapProps) {
  const { language } = useLanguage();
  const tr = (es: string, en: string) => (language === "en" ? en : es);
  const tunneledAccess = isTunneledAccess();
  const query = useInfiniteQuery({
    queryKey: ["execution", executionId, "python-operations", nodeKey],
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      ExecutionsApi.pythonOperations(executionId, nodeKey, pageParam, PAGE_SIZE),
    getNextPageParam: (lastPage) => {
      const nextOffset = lastPage.offset + lastPage.operations.length;
      return nextOffset < lastPage.total ? nextOffset : undefined;
    },
    enabled: Boolean(executionId && nodeKey),
    retry: false,
    refetchInterval: live
      ? pollInterval(2_000, tunneledAccess ? 15_000 : 5_000)
      : false,
  });

  if (query.isLoading) {
    return (
      <div className={`rounded-lg border border-line bg-bg-base/45 p-3 ${embedded ? "mt-3" : ""}`}>
        <div className="h-4 w-40 animate-pulse rounded bg-bg-hover" />
        <div className="mt-3 h-14 animate-pulse rounded bg-bg-hover/70" />
      </div>
    );
  }

  if (query.isError) {
    return (
      <div className={`rounded-lg border border-rose-500/35 bg-rose-500/10 p-3 ${embedded ? "mt-3" : ""}`}>
        <div className="flex items-center gap-2 text-xs font-semibold text-rose-300">
          <AlertTriangle className="h-4 w-4" />
          {tr("No se pudo cargar el mapa interno", "Could not load the internal map")}
        </div>
        <div className="mt-1 text-xs text-rose-200/90">
          {friendlyErrorMessage(query.error, tr("Intenta nuevamente.", "Try again."))}
        </div>
      </div>
    );
  }

  const pages = query.data?.pages;
  const map = pages?.[0];
  if (!map) return null;
  const operations = pages.flatMap((page) => page.operations);

  const summary = [
    {
      action: "preserve" as const,
      value: map.preserved_operations,
      label: tr("conserva", "preserved"),
      icon: CheckCircle2,
    },
    {
      action: "rerun" as const,
      value: map.rerun_operations,
      label: tr("ejecuta", "runs again"),
      icon: RotateCcw,
    },
    {
      action: "block" as const,
      value: map.blocked_operations,
      label: tr("revisar", "review"),
      icon: XCircle,
    },
    {
      action: "running" as const,
      value: map.running_operations,
      label: tr("en curso", "in progress"),
      icon: Activity,
    },
  ].filter((item) => item.value > 0);

  return (
    <section className={`overflow-hidden rounded-lg border border-line bg-bg-base/45 ${embedded ? "mt-3" : ""}`}>
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-3 py-2.5">
        <div>
          <div className="flex items-center gap-2 text-sm font-semibold text-ink-primary">
            <ShieldCheck className="h-4 w-4 text-brand-400" />
            {tr("Mapa de recuperación interna", "Internal recovery map")}
          </div>
          <div className="mt-0.5 text-[11px] text-ink-muted">
            {map.total}{" "}
            {map.catalog_complete
              ? tr("minioperación(es) declaradas", "declared internal operation(s)")
              : tr("minioperación(es) observadas", "observed internal operation(s)")}
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {summary.map(({ action, value, label, icon: Icon }) => (
            <span
              key={action}
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-1 text-[10px] font-semibold ${ACTION_STYLE[action]}`}
            >
              <Icon className="h-3 w-3" /> {value} {label}
            </span>
          ))}
        </div>
      </div>

      {!map.strict_contract || map.total === 0 ? (
        <div className="p-3">
          <div className={`rounded-md border px-3 py-2 text-xs leading-relaxed ${
            map.strict_contract
              ? "border-sky-500/30 bg-sky-500/5 text-ink-secondary"
              : "border-rose-500/35 bg-rose-500/10 text-rose-200"
          }`}>
            {map.strict_contract
              ? tr(
                  "El nodo declaró protección, pero terminó antes de reportar su primera minioperación.",
                  "The node declared protection but ended before reporting its first internal operation.",
                )
              : tr(
                  "Este proyecto todavía no reporta checkpoints internos. Dagflow no asumirá que repetir sus escrituras es seguro.",
                  "This project does not report internal checkpoints yet. Dagflow will not assume that repeating its writes is safe.",
                )}
          </div>
        </div>
      ) : (
        <div className="divide-y divide-line">
          {operations.map((operation, index) => {
            const meta = actionMeta(operation.recovery_action, tr);
            const Icon = meta.icon;
            return (
              <div key={operation.operation_id} className="px-3 py-2.5">
                <div className="flex items-start gap-2.5">
                  <span className="mt-0.5 flex h-5 min-w-5 items-center justify-center rounded border border-line bg-bg-input font-mono text-[10px] text-ink-muted">
                    {index + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0 break-all font-mono text-xs font-semibold text-ink-primary">
                        {operation.operation_key}
                      </div>
                      <span className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${ACTION_STYLE[operation.recovery_action]}`}>
                        <Icon className="h-3 w-3" /> {meta.label}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-ink-muted">
                      <span className="inline-flex items-center gap-1">
                        <Database className="h-3 w-3" /> {effectLabel(operation.effect, tr)}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Clock3 className="h-3 w-3" /> {durationLabel(operation.duration_ms, tr)}
                      </span>
                      <span>{tr("Intento", "Attempt")} {operation.attempt}</span>
                      {operation.reused_from_execution_id && (
                        <span>#{operation.reused_from_execution_id} {tr("conservada", "preserved")}</span>
                      )}
                    </div>
                    <div className="mt-1.5 text-[11px] leading-relaxed text-ink-secondary">
                      {decisionReason(operation, tr)}
                    </div>
                    {operation.error_type && operation.recovery_action !== "preserve" && (
                      <div className="mt-1 break-words font-mono text-[10px] text-rose-300/90">
                        {operation.error_type}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="border-t border-line px-3 py-2 text-[10px] leading-relaxed text-ink-muted">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span>
            {map.catalog_complete
              ? tr(
                  "Catálogo completo: también aparecen las minioperaciones que aún no habían iniciado.",
                  "Complete catalog: internal operations that had not started are included too.",
                )
              : tr(
                  "Proyecto sin catálogo anticipado: solo aparecen minioperaciones que alcanzó a reportar.",
                  "Project without an early catalog: only reported internal operations are shown.",
                )}
          </span>
          {query.hasNextPage && (
            <button
              type="button"
              className="btn-secondary shrink-0"
              disabled={query.isFetchingNextPage}
              onClick={() => query.fetchNextPage()}
            >
              {query.isFetchingNextPage
                ? tr("Cargando…", "Loading…")
                : tr(`Cargar más (${operations.length} de ${map.total})`, `Load more (${operations.length} of ${map.total})`)}
            </button>
          )}
        </div>
        {query.isFetchNextPageError && (
          <div className="mt-2 text-rose-300">
            {tr("No se pudo cargar la siguiente página. Puedes intentarlo nuevamente.", "Could not load the next page. You can try again.")}
          </div>
        )}
      </div>
    </section>
  );
}
