import { Languages } from "lucide-react";
import { useLanguage, useTr } from "../lib/i18n";

export function LanguageToggle() {
  const tr = useTr();
  const { language, setLanguage } = useLanguage();

  return (
    <button
      type="button"
      className="inline-flex h-7 items-center gap-1.5 rounded-full border border-line bg-bg-input px-2 text-[11px] font-semibold text-ink-secondary transition-colors hover:border-brand-500/60 hover:text-ink-primary"
      onClick={() => setLanguage(language === "es" ? "en" : "es")}
      title={language === "es" ? "Switch to English" : tr("Cambiar a español", "Switch to Spanish")}
      aria-label={language === "es" ? "Idioma" : "Language"}
    >
      <Languages className="h-3.5 w-3.5" />
      {language.toUpperCase()}
    </button>
  );
}
