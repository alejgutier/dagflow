// Only an invalidation nonce crosses tabs. Never publish credential values.
const STORAGE_KEY = "dagflow:secrets-changed";
const EVENT = "dagflow:secrets-changed";

export function publishSecretChange() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(EVENT));
  try { window.localStorage.setItem(STORAGE_KEY, `${Date.now()}:${Math.random()}`); }
  catch { /* Storage can be disabled; same-tab invalidation still works. */ }
}

export function subscribeSecretChanges(listener: () => void) {
  const onStorage = (event: StorageEvent) => { if (event.key === STORAGE_KEY || event.key === null) listener(); };
  window.addEventListener(EVENT, listener);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(EVENT, listener);
    window.removeEventListener("storage", onStorage);
  };
}
