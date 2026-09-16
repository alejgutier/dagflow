/**
 * Theme management — light is the default, dark is opt-in.
 * Persisted to localStorage and applied as `<html class="dark">`.
 */
export type Theme = "light" | "dark";

const STORAGE_KEY = "dagflow_theme";
const listeners = new Set<(t: Theme) => void>();
let currentTheme: Theme | null = null;

export function getStoredTheme(): Theme {
  if (currentTheme) return currentTheme;
  const v = localStorage.getItem(STORAGE_KEY);
  return v === "dark" ? "dark" : "light";
}

export function applyTheme(theme: Theme) {
  const root = document.documentElement;
  const apply = () => {
    currentTheme = theme;
    root.classList.toggle("dark", theme === "dark");
    localStorage.setItem(STORAGE_KEY, theme);
    listeners.forEach((cb) => cb(theme));
  };
  const startViewTransition = (
    document as Document & { startViewTransition?: (callback: () => void) => void }
  ).startViewTransition;
  if (typeof startViewTransition === "function" && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    try {
      startViewTransition(apply);
      return;
    } catch {
      /* Fall back to immediate application if the browser rejects the transition. */
    }
  }
  apply();
}

export function subscribeTheme(cb: (t: Theme) => void): () => void {
  listeners.add(cb);
  cb(getStoredTheme());
  return () => {
    listeners.delete(cb);
  };
}

/** Call once at app startup before React renders, to avoid a flash. */
export function bootstrapTheme(): Theme {
  const t = getStoredTheme();
  currentTheme = t;
  document.documentElement.classList.toggle("dark", t === "dark");
  return t;
}
