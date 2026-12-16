import { createContext, useCallback, useContext, useEffect, useMemo, useSyncExternalStore } from "react";
import type { AuthUser } from "../lib/auth";
import { isWorkspaceItem, workspaceItemKey, type WorkspaceItem, type WorkspaceKind } from "../lib/workspaceNavigation";

type WorkspacePreferences = { recent: WorkspaceItem[]; favorites: WorkspaceItem[] };

const EMPTY_PREFERENCES: WorkspacePreferences = { recent: [], favorites: [] };
const RECENT_LIMIT = 12;
const CHANGE_EVENT = "dagflow:workspace-preferences";

export const WorkspaceScopeContext = createContext<string | null>(null);

export function workspaceScope(user: AuthUser | null) {
  return user ? `${user.id}:${encodeURIComponent(user.created_at)}` : null;
}

export function useWorkspaceScope() {
  return useContext(WorkspaceScopeContext);
}

function readPreferences(raw: string | null): WorkspacePreferences {
  if (!raw) return EMPTY_PREFERENCES;
  try {
    const value = JSON.parse(raw) as Partial<WorkspacePreferences> | null;
    const itemRefs = (items: unknown) => Array.isArray(items)
      ? items.filter(isWorkspaceItem).map(({ kind, id }) => ({ kind, id }))
      : [];
    return {
      recent: itemRefs(value?.recent).slice(0, RECENT_LIMIT),
      favorites: itemRefs(value?.favorites),
    };
  } catch {
    return EMPTY_PREFERENCES;
  }
}

function storageKey(scope: string) {
  return `dagflow.workspace.v1:${scope}`;
}

function readRaw(key: string | null) {
  if (!key) return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function updatePreferences(key: string, update: (state: WorkspacePreferences) => WorkspacePreferences) {
  const current = readPreferences(readRaw(key));
  const next = update(current);
  if (next === current) return;
  try {
    window.localStorage.setItem(key, JSON.stringify(next));
    window.dispatchEvent(new Event(CHANGE_EVENT));
  } catch {
    // Preferences are optional when the browser disables storage.
  }
}

export function useWorkspacePreferences() {
  const scope = useWorkspaceScope();
  const key = scope ? storageKey(scope) : null;
  const subscribe = useCallback((notify: () => void) => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === key || event.key === null) notify();
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener(CHANGE_EVENT, notify);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(CHANGE_EVENT, notify);
    };
  }, [key]);
  const raw = useSyncExternalStore(subscribe, () => readRaw(key), () => null);
  const preferences = useMemo(() => readPreferences(raw), [raw]);

  const toggleFavorite = useCallback((item: WorkspaceItem) => {
    if (!key) return;
    const itemKey = workspaceItemKey(item);
    updatePreferences(key, (state) => {
      const favorites = state.favorites.filter((entry) => workspaceItemKey(entry) !== itemKey);
      if (favorites.length === state.favorites.length) favorites.unshift({ kind: item.kind, id: item.id });
      return { ...state, favorites };
    });
  }, [key]);

  return { ...preferences, available: key !== null, toggleFavorite };
}

export function useRememberOpened(kind: WorkspaceKind, id: number | undefined) {
  const scope = useWorkspaceScope();
  useEffect(() => {
    if (!scope || !id) return;
    const item = { kind, id };
    const itemKey = workspaceItemKey(item);
    updatePreferences(storageKey(scope), (state) => {
      if (state.recent[0] && workspaceItemKey(state.recent[0]) === itemKey) return state;
      const recent = state.recent.filter((entry) => workspaceItemKey(entry) !== itemKey);
      return { ...state, recent: [item, ...recent].slice(0, RECENT_LIMIT) };
    });
  }, [kind, id, scope]);
}
