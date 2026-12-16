const STORAGE_KEY = "dagflow:desktop-access";
const CREDENTIAL = /^[0-9a-f]{64}\.[0-9a-f]{64}$/;
let credentialInMemory: string | undefined;

function desktopCredential() {
  if (typeof window === "undefined" || !["127.0.0.1", "localhost"].includes(window.location?.hostname)) return;
  const fragment = window.location.hash;
  if (fragment.startsWith("#dagflow-desktop=")) {
    const credential = fragment.slice("#dagflow-desktop=".length);
    if (CREDENTIAL.test(credential)) {
      credentialInMemory = credential;
      try {
        window.sessionStorage.setItem(STORAGE_KEY, credential);
      } catch {
        // The active tab can still use its launch credential in memory.
      }
    }
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
  }
  if (credentialInMemory) return credentialInMemory;
  try {
    const stored = window.sessionStorage.getItem(STORAGE_KEY);
    if (stored && CREDENTIAL.test(stored)) return stored;
  } catch {
    // Storage is optional for the current page load.
  }
}

export function desktopApiToken() {
  return desktopCredential()?.split(".")[0];
}

export function desktopStreamToken() {
  return desktopCredential()?.split(".")[1];
}
