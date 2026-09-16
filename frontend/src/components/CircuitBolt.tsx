import { useId } from "react";

type CircuitBoltProps = {
  className?: string;
  opacity?: number;
  tone?: "gradient" | "copper";
};

/** Decorative Dagflow circuit bolt. Brand artwork belongs in DagflowMark instead. */
export function CircuitBolt({ className = "", opacity = 1, tone = "gradient" }: CircuitBoltProps) {
  const gradientId = `dagflow-bolt-${useId().replace(/:/g, "")}`;
  const boltFill = tone === "copper" ? "#b87535" : `url(#${gradientId})`;

  return (
    <svg
      className={className}
      viewBox="0 0 72 112"
      fill="none"
      aria-hidden="true"
      focusable="false"
      style={{ opacity }}
    >
      <defs>
        <linearGradient id={gradientId} x1="12" y1="8" x2="61" y2="105" gradientUnits="userSpaceOnUse">
          <stop stopColor="#fb923c" />
          <stop offset="0.5" stopColor="#d97706" />
          <stop offset="1" stopColor="#9a4f22" />
        </linearGradient>
      </defs>

      <path
        d="M43 3 10 61h22l-9 48 39-65H40L43 3Z"
        fill={boltFill}
        stroke="currentColor"
        strokeOpacity="0.14"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <g stroke="white" strokeOpacity="0.38" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round">
        <path d="m39 17-18 35h18L31 91" />
        <path d="m43 17-12 30h18L35 84" />
        <path d="M24 57h25" />
        <path d="M30 68h12" />
      </g>
      <g fill="white" fillOpacity="0.72">
        <circle cx="39" cy="17" r="1.8" />
        <circle cx="21" cy="52" r="1.8" />
        <circle cx="39" cy="57" r="1.8" />
        <circle cx="30" cy="68" r="1.8" />
        <circle cx="31" cy="91" r="1.8" />
      </g>
    </svg>
  );
}
