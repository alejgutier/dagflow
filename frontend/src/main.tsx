import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import App from "./App";
import { ToastProvider } from "./components/Toast";
import { LanguageProvider } from "./lib/i18n";
import { isTunneledAccess } from "./lib/networkProfile";
import { registerDagflowServiceWorker } from "./lib/serviceWorker";
import { bootstrapTheme } from "./lib/theme";
import { schedulePrimaryRouteWarmup } from "./lib/routeModules";
import { desktopApiToken } from "./lib/desktopAccess";
import "./index.css";

const DAGFLOW_FAVICON_URL = "/dagflow-favicon-fox-v3.png";

function installDagflowFavicon() {
  document.head
    .querySelectorAll<HTMLLinkElement>('link[rel~="icon"]')
    .forEach((link) => link.remove());

  const favicon = document.createElement("link");
  favicon.rel = "icon";
  favicon.type = "image/png";
  favicon.sizes = "32x32";
  favicon.href = DAGFLOW_FAVICON_URL;
  document.head.appendChild(favicon);
}

// Apply persisted theme class on <html> before React renders to avoid a flash
installDagflowFavicon();
desktopApiToken();
bootstrapTheme();
registerDagflowServiceWorker();

const tunneledAccess = isTunneledAccess();
const CHUNK_RELOAD_KEY = "dagflow:chunk-reload-attempted";

window.addEventListener("vite:preloadError", (event) => {
  event.preventDefault();
  if (!tunneledAccess) return;
  const lastReload = Number(window.sessionStorage.getItem(CHUNK_RELOAD_KEY) ?? 0);
  if (Date.now() - lastReload < 30_000) return;
  window.sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
  window.location.reload();
});

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      refetchOnReconnect: !tunneledAccess,
      refetchIntervalInBackground: false,
      retry: tunneledAccess ? 0 : 2,
      retryDelay: (attemptIndex) =>
        Math.min(1000 * 2 ** attemptIndex, tunneledAccess ? 6000 : 4000),
      staleTime: tunneledAccess ? 5 * 60_000 : 20_000,
      gcTime: tunneledAccess ? 20 * 60_000 : 5 * 60_000,
      placeholderData: (previousData: unknown) => previousData,
    },
  },
});

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <LanguageProvider>
          <ToastProvider>
            <App />
          </ToastProvider>
        </LanguageProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </React.StrictMode>,
);

schedulePrimaryRouteWarmup();
