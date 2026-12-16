import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState } from "react";
import { useWorkspaceScope } from "./useWorkspacePreferences";

type DraftGuard = {
  report: (discard: (() => void) | null) => void;
  requestClose: () => void;
};

export const DraftGuardContext = createContext<DraftGuard | null>(null);

// Keep drafts in this tab's memory, including when the browser goes back in
// the SPA. Never write editable values or credentials to browser storage.
const drafts = new Map<string, { baseline: string; values: unknown }>();
let activeScope: string | null = null;

export function clearFormDraftsOnScopeChange(scope: string | null) {
  if (activeScope === scope) return;
  drafts.clear();
  activeScope = scope;
}

export function useFormDraft<T>(id: string, initial: () => T) {
  const scope = useWorkspaceScope();
  const guard = useContext(DraftGuardContext);
  const [initialValues] = useState(initial);
  const [defaults, setDefaults] = useState(initialValues);
  const baseline = JSON.stringify(initialValues);
  const key = scope && guard ? `${scope}:${id}` : null;
  const restore = () => {
    const draft = key ? drafts.get(key) : undefined;
    return draft?.baseline === baseline ? draft.values as T : undefined;
  };
  const [values, setValues] = useState(() => restore() ?? initialValues);
  const restoredKey = useRef(key);
  const accepted = useRef(false);
  const dirty = JSON.stringify(values) !== JSON.stringify(defaults);
  const applyDefaults = useCallback((update: (current: T) => T) => {
    setDefaults(update);
    setValues(update);
  }, []);

  useLayoutEffect(() => {
    if (accepted.current || !guard) return;
    if (key && restoredKey.current !== key) {
      restoredKey.current = key;
      const pending = drafts.get(key);
      if (!dirty && pending?.baseline === baseline) {
        setValues(pending.values as T);
        return;
      }
    }
    if (key) {
      if (dirty) drafts.set(key, { baseline, values });
      else drafts.delete(key);
    }
    guard.report(dirty ? () => {
      if (key) drafts.delete(key);
    } : null);
  }, [baseline, dirty, guard, key, values]);

  const accept = () => {
    accepted.current = true;
    if (key) drafts.delete(key);
    guard?.report(null);
  };
  return { values, setValues, applyDefaults, accept, requestClose: guard?.requestClose };
}
