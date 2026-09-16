import { Moon, Sun } from "lucide-react";
import { useTheme } from "../hooks/useTheme";
import { useLanguage } from "../lib/i18n";

export function ThemeToggle({ className = "" }: { className?: string }) {
  const { theme, toggle } = useTheme();
  const { t } = useLanguage();
  const isDark = theme === "dark";
  return (
    <button
      type="button"
      onClick={toggle}
      title={isDark ? t("app.themeLight") : t("app.themeDark")}
      aria-label={t("app.theme")}
      className={
        "group relative inline-flex h-7 w-12 items-center overflow-hidden rounded-full border border-line bg-bg-input transition-[border-color,background,box-shadow] duration-300 hover:border-brand-500/60 hover:shadow-[0_0_0_3px_rgb(var(--color-accent)/0.08)] " +
        className
      }
    >
      <span className="absolute inset-0 bg-[linear-gradient(135deg,rgb(var(--bg-panel)),rgb(var(--bg-input)))] transition-opacity duration-300 dark:opacity-0" />
      <span
        className="absolute inset-0 opacity-0 transition-opacity duration-300 dark:opacity-100"
        style={{
          background:
            "radial-gradient(circle at 72% 42%, rgb(var(--color-accent) / 0.22), transparent 32%), linear-gradient(135deg, rgb(var(--bg-sidebar)), rgb(var(--bg-panel)))",
        }}
      />
      <span
        className={
          "absolute z-10 flex h-5 w-5 items-center justify-center rounded-full text-white shadow-sm ring-1 ring-white/10 transition-transform duration-300 ease-out " +
          (isDark ? "translate-x-6" : "translate-x-1")
        }
        style={{
          background: isDark
            ? "linear-gradient(135deg, rgb(var(--bg-hover)), rgb(var(--bg-sidebar)))"
            : "linear-gradient(135deg, #c18443, #7a431d)",
          boxShadow: isDark
            ? "0 6px 16px -8px rgba(0,0,0,.9), 0 0 14px -7px rgb(var(--color-accent))"
            : "0 6px 14px -9px rgba(122,67,29,.85)",
        }}
      >
        {isDark ? <Moon className="h-3 w-3" /> : <Sun className="h-3 w-3" />}
      </span>
    </button>
  );
}
