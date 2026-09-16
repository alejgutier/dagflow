import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";

export interface BreadcrumbItem {
  label: string;
  to?: string;
}

export function PageHeader({
  title,
  subtitle,
  actions,
  breadcrumbs,
  compact = false,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  breadcrumbs?: BreadcrumbItem[];
  compact?: boolean;
}) {
  return (
    <div className={compact ? "mb-3" : "mb-5"}>
      {breadcrumbs && breadcrumbs.length > 0 && (
        <nav className="mb-2 flex items-center gap-1 text-xs text-ink-muted">
          {breadcrumbs.map((b, i) => {
            const last = i === breadcrumbs.length - 1;
            return (
              <span key={i} className="flex items-center gap-1">
                {b.to && !last ? (
                  <Link
                    to={b.to}
                    className="transition-colors hover:text-ink-primary"
                  >
                    {b.label}
                  </Link>
                ) : (
                  <span className={last ? "text-ink-secondary" : ""}>
                    {b.label}
                  </span>
                )}
                {!last && <ChevronRight className="h-3 w-3 opacity-60" />}
              </span>
            );
          })}
        </nav>
      )}
      <div className={`flex flex-col md:flex-row md:items-end md:justify-between ${compact ? "gap-2" : "gap-3"}`}>
        <div className="min-w-0">
          <h1 className={`${compact ? "text-[22px]" : "text-[26px]"} font-semibold tracking-tight text-ink-primary`}>
            {title}
          </h1>
          {subtitle && (
            <p className={`mt-1 max-w-3xl text-sm text-ink-secondary ${compact ? "leading-5" : "leading-6"}`}>{subtitle}</p>
          )}
        </div>
        {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </div>
  );
}
