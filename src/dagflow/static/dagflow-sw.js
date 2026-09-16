const VERSION = "2026-08-03-fox-favicon-v3";
const STATIC_CACHE = `dagflow-static-${VERSION}`;
const API_CACHE = `dagflow-api-${VERSION}`;
const CORE_ASSETS = [
  "/",
  "/dagflow-favicon-fox-v3.png",
  "/dagflow-favicon-fox-512.png",
  "/dagflow-fox-head.png",
];
const API_NETWORK_TIMEOUT_MS = 7_000;
const NAVIGATION_NETWORK_TIMEOUT_MS = 8_000;
const MAX_API_ENTRIES = 80;

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) => cache.addAll(CORE_ASSETS))
      .catch(() => undefined),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith("dagflow-") && key !== STATIC_CACHE && key !== API_CACHE)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "DAGFLOW_WARM_CACHE") {
    event.waitUntil(warmStaticCache());
  }
  if (event.data?.type === "DAGFLOW_CLEAR_API_CACHE") {
    event.waitUntil(caches.delete(API_CACHE));
  }
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(networkFirst(request, STATIC_CACHE, NAVIGATION_NETWORK_TIMEOUT_MS, "/"));
    return;
  }

  if (isStaticAsset(url)) {
    event.respondWith(cacheFirst(request, STATIC_CACHE));
    return;
  }

  if (isCacheableApi(url)) {
    event.respondWith(staleWhileRevalidate(event, request, API_CACHE, API_NETWORK_TIMEOUT_MS));
  }
});

function isStaticAsset(url) {
  return (
    url.pathname.startsWith("/assets/") ||
    /\.(?:js|css|svg|png|jpg|jpeg|webp|ico|woff2?)$/i.test(url.pathname)
  );
}

function isCacheableApi(url) {
  if (!url.pathname.startsWith("/api/")) return false;
  return ![
    "/api/auth/",
    "/api/workflows",
    "/api/stream",
    "/api/streaming",
  ].some((blocked) => url.pathname.startsWith(blocked)) && !/\/logs(?:\/|$)/i.test(url.pathname);
}

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) cache.put(request, response.clone()).catch(() => undefined);
  return response;
}

async function networkFirst(request, cacheName, timeoutMs, fallbackUrl) {
  const cache = await caches.open(cacheName);
  const cached = fallbackUrl ? await cache.match(fallbackUrl) : await cache.match(request);
  const network = fetch(request)
    .then((response) => {
      if (response.ok) {
        cache.put(request, response.clone()).catch(() => undefined);
        if (cacheName === API_CACHE) trimCache(cache, MAX_API_ENTRIES).catch(() => undefined);
      }
      return response;
    })
    .catch(() => cached);

  if (!cached) return network;

  const timeout = new Promise((resolve) => {
    setTimeout(() => resolve(cached), timeoutMs);
  });
  return Promise.race([network, timeout]);
}

async function staleWhileRevalidate(event, request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  const network = fetch(request)
    .then((response) => {
      if (response.ok) {
        cache.put(request, response.clone()).catch(() => undefined);
        trimCache(cache, MAX_API_ENTRIES).catch(() => undefined);
      }
      return response;
    })
    .catch(() => cached);

  if (cached) {
    event.waitUntil(network.catch(() => undefined));
    return cached;
  }
  return network;
}

async function warmStaticCache() {
  const cache = await caches.open(STATIC_CACHE);
  await Promise.all(CORE_ASSETS.map((asset) => cache.add(asset).catch(() => undefined)));
  const indexResponse = await fetch("/", { cache: "no-store" }).catch(() => null);
  if (!indexResponse?.ok) return;
  const html = await indexResponse.clone().text().catch(() => "");
  await cache.put("/", indexResponse).catch(() => undefined);
  const assets = Array.from(html.matchAll(/(?:src|href)="([^"]+)"/g))
    .map((match) => match[1])
    .filter((asset) => asset.startsWith("/assets/") || isStaticAsset(new URL(asset, self.location.origin)))
    .slice(0, 40);
  await Promise.all(assets.map((asset) => cache.add(asset).catch(() => undefined)));
}

async function trimCache(cache, maxEntries) {
  const keys = await cache.keys();
  if (keys.length <= maxEntries) return;
  await Promise.all(keys.slice(0, keys.length - maxEntries).map((key) => cache.delete(key)));
}
