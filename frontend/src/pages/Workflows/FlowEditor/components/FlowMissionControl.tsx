import { T, useTr } from "../../../../lib/i18n";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Activity,
  CheckCircle2,
  ChevronDown,
  CircleStop,
  Clock3,
  ExternalLink,
  XCircle,
} from "lucide-react";

import type { ExecutionStatus } from "../../../../lib/types";

export interface FlowMissionExecutionOption {
  id: number;
  status: ExecutionStatus;
}

interface FlowMissionControlProps {
  status: ExecutionStatus;
  durationLabel: string;
  completed: number;
  total: number;
  progressPercent: number;
  executionId: number;
  executions: FlowMissionExecutionOption[];
  onOpenExecution: (executionId: number) => void;
}

function statusPresentation(status: ExecutionStatus, tr: (es: string, en: string) => string) {
  if (status === "success" || status === "skipped") {
    return {
      label: status === "skipped" ? tr("Finalizado sin cambios", "Completed without changes") : tr("Finalizado", "Completed"),
      Icon: CheckCircle2,
      className: "is-success",
    };
  }
  if (status === "failed") {
    return { label: tr("Falló", "Failed"), Icon: XCircle, className: "is-failed" };
  }
  if (status === "cancelled") {
    return { label: tr("Cancelado", "Cancelled"), Icon: CircleStop, className: "is-cancelled" };
  }
  if (status === "paused") {
    return { label: tr("Pausado", "Paused"), Icon: Clock3, className: "is-paused" };
  }
  return {
    label: status === "queued" || status === "pending" ? tr("Preparando", "Preparing") : tr("En ejecución", "Running"),
    Icon: Activity,
    className: status === "queued" || status === "pending" ? "is-pending" : "is-running",
  };
}

export function FlowMissionControl({
  status,
  durationLabel,
  completed,
  total,
  progressPercent,
  executionId,
  executions,
  onOpenExecution,
}: FlowMissionControlProps) {
  const tr = useTr();
  const [executionMenuOpen, setExecutionMenuOpen] = useState(false);
  const [executionMenuPosition, setExecutionMenuPosition] = useState<{ left: number; top: number } | null>(null);
  const executionPickerRef = useRef<HTMLDivElement>(null);
  const executionButtonRef = useRef<HTMLButtonElement>(null);
  const executionMenuRef = useRef<HTMLDivElement>(null);
  const presentation = statusPresentation(status, tr);
  const MissionIcon = presentation.Icon;
  const executionIsMoving = ["pending", "queued", "running"].includes(status);
  const liveExecutions = executions.filter((execution) =>
    ["pending", "queued", "running", "paused"].includes(execution.status),
  );
  const availableExecutions = Array.from(
    new Map(
      ((["pending", "queued", "running", "paused"].includes(status) && liveExecutions.length > 0)
        ? liveExecutions
        : [{ id: executionId, status }])
        .filter((execution) => Number.isFinite(execution.id) && execution.id > 0)
        .map((execution) => [execution.id, execution]),
    ).values(),
  ).sort((left, right) => right.id - left.id);
  const hasMultipleExecutions = availableExecutions.length > 1;
  const multipleExecutionsLabel = tr(
    `Ver ${availableExecutions.length} ejecuciones simultáneas`,
    `View ${availableExecutions.length} concurrent runs`,
  );

  useEffect(() => {
    if (!executionMenuOpen) return;

    const closeFromOutside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (
        !executionPickerRef.current?.contains(target) &&
        !executionMenuRef.current?.contains(target)
      ) {
        setExecutionMenuOpen(false);
      }
    };
    const closeFromKeyboard = (event: KeyboardEvent) => {
      if (event.key === "Escape") setExecutionMenuOpen(false);
    };

    document.addEventListener("pointerdown", closeFromOutside);
    document.addEventListener("keydown", closeFromKeyboard);
    return () => {
      document.removeEventListener("pointerdown", closeFromOutside);
      document.removeEventListener("keydown", closeFromKeyboard);
    };
  }, [executionMenuOpen]);

  useEffect(() => {
    if (!executionMenuOpen) return;
    const updatePosition = () => {
      const bounds = executionButtonRef.current?.getBoundingClientRect();
      if (!bounds) return;
      const menuWidth = 224;
      const menuHeight = Math.min(280, 45 + availableExecutions.length * 38);
      const viewportPadding = 8;
      const spaceBelow = window.innerHeight - bounds.bottom - viewportPadding;
      const spaceAbove = bounds.top - viewportPadding;
      const openBelow = spaceBelow >= menuHeight || spaceBelow >= spaceAbove;
      setExecutionMenuPosition({
        left: Math.max(
          viewportPadding,
          Math.min(bounds.left, window.innerWidth - menuWidth - viewportPadding),
        ),
        top: openBelow
          ? Math.max(
              viewportPadding,
              Math.min(bounds.bottom + 8, window.innerHeight - menuHeight - viewportPadding),
            )
          : Math.max(viewportPadding, bounds.top - menuHeight - 8),
      });
    };
    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [availableExecutions.length, executionMenuOpen]);

  useEffect(() => {
    if (!hasMultipleExecutions) setExecutionMenuOpen(false);
  }, [hasMultipleExecutions]);

  const openExecution = (targetExecutionId: number) => {
    setExecutionMenuOpen(false);
    onOpenExecution(targetExecutionId);
  };

  return (
    <section
      className={`flow-mission-control ${presentation.className}`}
      aria-label={`${tr("Estado de la ejecución", "Execution status")} ${executionId}: ${presentation.label}`}
      data-testid="flow-mission-control"
    >
      <div className="flow-mission-status">
        <span className="flow-mission-status-icon">
          <MissionIcon />
        </span>
        <span className="truncate">{presentation.label}</span>
        <div className="flow-mission-execution-picker" ref={executionPickerRef}>
          <button
            ref={executionButtonRef}
            type="button"
            className="flow-mission-concurrency"
            title={
              hasMultipleExecutions
                ? multipleExecutionsLabel
                : tr(`Ver logs de la ejecución #${availableExecutions[0]?.id ?? executionId}`, `View logs of execution #${availableExecutions[0]?.id ?? executionId}`)
            }
            aria-label={
              hasMultipleExecutions
                ? multipleExecutionsLabel
                : tr(`Ver logs de la ejecución #${availableExecutions[0]?.id ?? executionId}`, `View logs of execution #${availableExecutions[0]?.id ?? executionId}`)
            }
            aria-haspopup={hasMultipleExecutions ? "menu" : undefined}
            aria-expanded={hasMultipleExecutions ? executionMenuOpen : undefined}
            onClick={() => {
              if (hasMultipleExecutions) {
                if (executionMenuOpen) {
                  setExecutionMenuOpen(false);
                } else {
                  setExecutionMenuPosition(null);
                  setExecutionMenuOpen(true);
                }
                return;
              }
              openExecution(availableExecutions[0]?.id ?? executionId);
            }}
          >
            {hasMultipleExecutions ? `${availableExecutions.length} ejec.` : `#${availableExecutions[0]?.id ?? executionId}`}
            {hasMultipleExecutions ? <ChevronDown className="flow-mission-concurrency-chevron" /> : null}
          </button>
          {hasMultipleExecutions && executionMenuOpen && executionMenuPosition && typeof document !== "undefined" ? createPortal(
            <div
              ref={executionMenuRef}
              className="flow-mission-execution-menu flow-mission-execution-menu-portal"
              role="menu"
              aria-label={tr("Ejecuciones simultáneas", "Concurrent runs")}
              style={executionMenuPosition}
            >
              <div className="flow-mission-execution-menu-heading">
                <span><T es={"Ejecuciones simultáneas"} en={"Concurrent runs"} /></span>
                <strong>{availableExecutions.length}</strong>
              </div>
              {availableExecutions.map((execution) => (
                <button
                  key={execution.id}
                  type="button"
                  className="flow-mission-execution-option"
                  role="menuitem"
                  onClick={() => openExecution(execution.id)}
                >
                  <span className="flow-mission-execution-option-id">#{execution.id}</span>
                  <span className="flow-mission-execution-option-status">
                    <span className={`flow-mission-execution-dot ${statusPresentation(execution.status, tr).className}`} />
                    {statusPresentation(execution.status, tr).label}
                  </span>
                  <ExternalLink />
                </button>
              ))}
            </div>,
            document.body,
          ) : null}
        </div>
      </div>
      <div className="flow-mission-progress">
        <div className="flow-mission-progress-heading">
          <span><T es={"Progreso"} en={"Progress"} /></span>
          <strong className="flow-mission-progress-percent">{progressPercent}%</strong>
        </div>
        <div
          className="flow-mission-progress-track"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progressPercent}
          aria-label={executionIsMoving ? tr("Ejecución en progreso", "Execution in progress") : tr(`Ejecución ${presentation.label.toLowerCase()}`, `Execution ${presentation.label.toLowerCase()}`)}
        >
          <span style={{ width: `${progressPercent}%` }} />
        </div>
      </div>
      <div className="flow-mission-metric flow-mission-duration">
        <span><T es={"Duración"} en={"Duration"} /></span>
        <strong><Clock3 />{durationLabel}</strong>
      </div>
      <div className="flow-mission-metric flow-mission-completed">
        <span><T es={"Completados"} en={"Completed"} /></span>
        <strong>{completed} / {total}</strong>
      </div>
    </section>
  );
}
