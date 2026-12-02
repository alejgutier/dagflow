import { AlertTriangle, BookOpen, CheckCircle2, ChevronDown, Clock, ListChecks } from "lucide-react";

type Translate = (es: string, en: string) => string;

interface GuideCopy {
  firstStep: string;
  nextStep: string;
  purpose: string;
}

interface GuideItem {
  complete: boolean;
  label: string;
}

interface NodeConfigGuidePanelProps {
  expanded: boolean;
  guide: GuideCopy;
  items: GuideItem[];
  missingItems: GuideItem[];
  progressPercent: number;
  tr: Translate;
  onExpandedChange: (expanded: boolean) => void;
}

export function NodeConfigGuidePanel({
  expanded,
  guide,
  items,
  missingItems,
  progressPercent,
  tr,
  onExpandedChange,
}: NodeConfigGuidePanelProps) {
  const completeCount = items.length - missingItems.length;
  return (
    <div className={"node-config-guide " + (missingItems.length ? "has-pending" : "is-ready")}>
      <button
        type="button"
        className="node-config-guide-summary"
        onClick={() => onExpandedChange(!expanded)}
        aria-expanded={expanded}
      >
        <span className="node-config-guide-icon">
          <BookOpen className="h-4 w-4" />
        </span>
        <span className="node-config-guide-summary-copy">
          <span className="node-config-guide-kicker">
            {tr("Guía de configuración", "Configuration guide")}
          </span>
          <span className="node-config-guide-title">{guide.purpose}</span>
        </span>
        <span className="node-config-guide-progress-pill">
          {items.length ? `${completeCount}/${items.length}` : tr("sin obligatorios", "no required")}
        </span>
        <span className={"node-config-guide-summary-state " + (missingItems.length ? "is-pending" : "is-complete")}>
          {missingItems.length
            ? tr(`${missingItems.length} pendiente(s)`, `${missingItems.length} pending`)
            : tr("Listo", "Ready")}
        </span>
        <ChevronDown className={"h-4 w-4 shrink-0 transition-transform " + (expanded ? "rotate-180" : "")} />
      </button>
      {!expanded && missingItems.length > 0 && <div className="border-t border-line px-3 py-2 text-xs text-ink-secondary">
        <span className="font-semibold">{tr("Pendiente: ", "Required: ")}</span>
        {missingItems.map((item) => item.label).join(" · ")}
      </div>}
      {expanded && (
        <div className="node-config-guide-body">
          <div className="node-config-guide-steps">
            <div className="node-config-guide-step">
              <span className="node-config-guide-step-index">1</span>
              <span className="node-config-guide-step-copy">
                <span className="node-config-guide-step-label">{tr("Primero", "First")}</span>
                <span>{guide.firstStep}</span>
              </span>
            </div>
            <div className="node-config-guide-step">
              <span className="node-config-guide-step-index">2</span>
              <span className="node-config-guide-step-copy">
                <span className="node-config-guide-step-label">
                  {missingItems.length ? tr("Después", "Then") : tr("Siguiente", "Next")}
                </span>
                <span>
                  {missingItems.length
                    ? tr("Completa lo pendiente antes de ejecutar.", "Complete pending items before running.")
                    : guide.nextStep}
                </span>
              </span>
            </div>
          </div>
          <div className="node-config-guide-required">
            <div className="node-config-guide-required-head">
              <ListChecks className="h-3.5 w-3.5" />
              <span>{tr("Obligatorio", "Required")}</span>
              <span className={missingItems.length ? "is-pending" : "is-complete"}>
                {missingItems.length
                  ? tr(`${missingItems.length} pendiente(s)`, `${missingItems.length} pending`)
                  : tr("Listo", "Ready")}
              </span>
            </div>
            <div className="node-config-guide-progress" aria-hidden="true">
              <span style={{ width: `${progressPercent}%` }} />
            </div>
            <div className="node-config-guide-chips">
              {items.length ? (
                items.map((item) => (
                  <span
                    key={item.label}
                    className={"node-config-guide-chip " + (item.complete ? "is-complete" : "is-pending")}
                  >
                    {item.complete ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />}
                    <span>{item.label}</span>
                  </span>
                ))
              ) : (
                <span className="node-config-guide-chip is-complete">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>{tr("Sin campos obligatorios", "No required fields")}</span>
                </span>
              )}
            </div>
            <div className="node-config-guide-next">
              <Clock className="h-3.5 w-3.5 shrink-0" />
              <span>
                {missingItems.length
                  ? tr("Listo para guardar cuando no haya pendientes.", "Ready to save when there are no pending items.")
                  : guide.nextStep}
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
