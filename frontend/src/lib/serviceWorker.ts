import { isTunneledAccess } from "./networkProfile";

const SW_URL = "/dagflow-sw.js";

export function registerDagflowServiceWorker() {
  if (!("serviceWorker" in navigator) || !import.meta.env.PROD) return;

  if (!isTunneledAccess()) {
    window.addEventListener("load", () => {
      navigator.serviceWorker
        .getRegistrations()
        .then((registrations) =>
          Promise.all(
            registrations
              .filter((registration) => registration.scope === `${window.location.origin}/`)
              .map((registration) => registration.unregister()),
          ),
        )
        .catch(() => undefined);
      if ("caches" in window) {
        window.caches
          .keys()
          .then((keys) =>
            Promise.all(
              keys
                .filter((key) => key.startsWith("dagflow-"))
                .map((key) => window.caches.delete(key)),
            ),
          )
          .catch(() => undefined);
      }
    });
    return;
  }

  window.addEventListener("load", () => {
    const browserWindow = window as Window & {
      requestIdleCallback?: (
        callback: () => void,
        options?: { timeout?: number },
      ) => number;
    };
    const register = () => {
      navigator.serviceWorker
        .register(SW_URL, { scope: "/" })
        .then((registration) => {
          registration.update().catch(() => undefined);
          if (isTunneledAccess() && registration.active) {
            registration.active.postMessage({ type: "DAGFLOW_WARM_CACHE" });
          }
        })
        .catch(() => undefined);
    };

    if (browserWindow.requestIdleCallback) {
      browserWindow.requestIdleCallback(register, { timeout: 4_000 });
    } else {
      browserWindow.setTimeout(register, isTunneledAccess() ? 2_000 : 800);
    }
  });
}
