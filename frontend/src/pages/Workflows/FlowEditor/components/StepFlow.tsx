import type { ReactNode } from "react";

interface StepFlowProps {
  children: ReactNode;
  className?: string;
}

interface StepFlowStepProps {
  children: ReactNode;
  description: string;
  icon: ReactNode;
  step: number;
  stepLabel?: string;
  title: string;
}

export function StepFlow({ children, className = "" }: StepFlowProps) {
  return (
    <div className={`divide-y divide-line overflow-hidden rounded-lg border border-line bg-bg-panel ${className}`}>
      {children}
    </div>
  );
}

export function StepFlowStep({
  children,
  description,
  icon,
  step,
  stepLabel = "Paso",
  title,
}: StepFlowStepProps) {
  return (
    <section className="grid grid-cols-[2.25rem_minmax(0,1fr)] gap-3 p-4">
      <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-brand-400/35 bg-brand-500/10 text-brand-700 dark:text-brand-200">
        {icon}
      </div>
      <div className="min-w-0">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <span className="text-[10px] font-bold uppercase text-brand-700 dark:text-brand-200">
            {stepLabel} {step}
          </span>
          <h4 className="text-sm font-semibold text-ink-primary">{title}</h4>
        </div>
        <p className="mt-1 text-xs leading-5 text-ink-secondary">{description}</p>
        <div className="mt-3">{children}</div>
      </div>
    </section>
  );
}
