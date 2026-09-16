import { useCallback, useEffect, useState } from "react";
import { applyTheme, getStoredTheme, subscribeTheme, type Theme } from "../lib/theme";

export function useTheme(): { theme: Theme; setTheme: (t: Theme) => void; toggle: () => void } {
  const [theme, setT] = useState<Theme>(getStoredTheme());

  useEffect(() => subscribeTheme(setT), []);
  const toggle = useCallback(() => {
    const current = getStoredTheme();
    applyTheme(current === "dark" ? "light" : "dark");
  }, []);

  return {
    theme,
    setTheme: applyTheme,
    toggle,
  };
}
