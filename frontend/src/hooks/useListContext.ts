import { useCallback, useEffect, useLayoutEffect, useMemo, useState, type SetStateAction } from "react";
import { useWorkspaceScope } from "./useWorkspacePreferences";

function readSession<T>(key: string | null, fallback: T): T {
  try {
    const raw = key ? window.sessionStorage.getItem(key) : null;
    return raw === null ? fallback : JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeSession(key: string, value: unknown) {
  try {
    window.sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // The list remains usable without browser storage.
  }
}

export function useListPreference<T>(name: string, fallback: T) {
  const scope = useWorkspaceScope();
  const key = scope ? `dagflow.list.v1:${scope}:${name}` : null;
  const [state, setState] = useState(() => ({ key, value: readSession(key, fallback) }));
  const value = state.key === key ? state.value : readSession(key, fallback);
  const setValue = useCallback((action: SetStateAction<T>) => {
    setState((previous) => {
      const current = previous.key === key ? previous.value : readSession(key, fallback);
      const next = typeof action === "function" ? (action as (value: T) => T)(current) : action;
      return previous.key === key && Object.is(next, current) ? previous : { key, value: next };
    });
  }, [fallback, key]);

  useEffect(() => {
    if (key && state.key === key) writeSession(key, state.value);
  }, [key, state]);

  return [value, setValue] as const;
}

const NO_SELECTION: number[] = [];

export function useListSelection(name: string) {
  const [ids, setIds] = useListPreference(name, NO_SELECTION);
  const selection = useMemo(() => new Set(ids), [ids]);
  const setSelection = useCallback((action: SetStateAction<Set<number>>) => {
    setIds((current) => {
      const previous = new Set(current);
      const next = typeof action === "function" ? action(previous) : action;
      return next === previous ? current : [...next];
    });
  }, [setIds]);
  return [selection, setSelection] as const;
}

export function useListScroll(name: string, ready: boolean) {
  const scope = useWorkspaceScope();

  useLayoutEffect(() => {
    const root = document.querySelector<HTMLElement>("[data-dagflow-scroll-root]");
    if (!root || !ready || !scope) return;
    const key = `dagflow.list.v1:${scope}:${name}.scroll`;
    root.scrollTop = readSession(key, 0);
    const save = () => writeSession(key, root.scrollTop);
    root.addEventListener("scroll", save, { passive: true });
    return () => root.removeEventListener("scroll", save);
  }, [name, ready, scope]);
}
