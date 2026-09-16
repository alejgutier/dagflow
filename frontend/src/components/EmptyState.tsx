import type { ReactNode } from "react";
import { CircuitBolt } from "./CircuitBolt";

function DefaultIllustration() {
  return (
    <svg
      width="120"
      height="80"
      viewBox="0 0 120 80"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden
    >
      <defs>
        <linearGradient id="dagflow-empty" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#f97316" stopOpacity="0.42" />
          <stop offset="100%" stopColor="#f97316" stopOpacity="0.05" />
        </linearGradient>
      </defs>
      <rect
        x="14"
        y="14"
        width="22"
        height="22"
        rx="6"
        stroke="#f97316"
        strokeOpacity="0.7"
        fill="url(#dagflow-empty)"
      />
      <rect
        x="50"
        y="6"
        width="22"
        height="22"
        rx="6"
        stroke="#f97316"
        strokeOpacity="0.55"
        fill="url(#dagflow-empty)"
      />
      <rect
        x="50"
        y="42"
        width="22"
        height="22"
        rx="6"
        stroke="#f97316"
        strokeOpacity="0.55"
        fill="url(#dagflow-empty)"
      />
      <rect
        x="86"
        y="24"
        width="22"
        height="22"
        rx="6"
        stroke="#f97316"
        strokeOpacity="0.7"
        fill="url(#dagflow-empty)"
      />
      <path
        d="M36 25 L50 17"
        stroke="#f97316"
        strokeOpacity="0.55"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <path
        d="M36 25 L50 53"
        stroke="#f97316"
        strokeOpacity="0.55"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <path
        d="M72 17 L86 35"
        stroke="#f97316"
        strokeOpacity="0.55"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <path
        d="M72 53 L86 35"
        stroke="#f97316"
        strokeOpacity="0.55"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function EmptyState({
  title,
  description,
  action,
  illustration,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  illustration?: ReactNode;
}) {
  return (
    <div className="relative flex flex-col items-center justify-center overflow-hidden rounded-lg border border-dashed border-line-strong bg-bg-panel/45 p-12 text-center">
      <CircuitBolt className="pointer-events-none absolute -right-8 -top-24 h-64 w-40 rotate-12 opacity-[0.035]" />
      <div className="relative mb-4 opacity-90">
        {illustration ?? <DefaultIllustration />}
      </div>
      <h3 className="relative text-sm font-semibold text-ink-primary">{title}</h3>
      {description && (
        <p className="relative mt-1 max-w-sm text-sm text-ink-secondary">{description}</p>
      )}
      {action && <div className="relative mt-5">{action}</div>}
    </div>
  );
}
