const TUNNEL_HOST_PATTERNS = [
  "github.dev",
  "app.github.dev",
  "devtunnels.ms",
  "tunnels.api.visualstudio.com",
  "trycloudflare.com",
  "ngrok-free.app",
  "ngrok.io",
  "loca.lt",
];

function isPrivateIpv4(hostname: string) {
  const parts = hostname.split(".").map((part) => Number(part));
  if (parts.length !== 4 || parts.some((part) => Number.isNaN(part) || part < 0 || part > 255)) {
    return false;
  }
  const [a, b] = parts;
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

function isLocalNetworkHost(hostname: string) {
  const host = hostname.toLowerCase();
  return (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host.endsWith(".local") ||
    host.endsWith(".lan") ||
    isPrivateIpv4(host)
  );
}

export function isTunneledAccess() {
  if (typeof window === "undefined") return false;
  const host = window.location.hostname.toLowerCase();
  if (!host || isLocalNetworkHost(host)) return false;
  return TUNNEL_HOST_PATTERNS.some((pattern) => host === pattern || host.endsWith(`.${pattern}`)) || /tunnel|vscode/i.test(host);
}

export function isLocalAccess() {
  if (typeof window === "undefined") return false;
  return isLocalNetworkHost(window.location.hostname);
}

export function pollInterval(normalMs: number, tunnelMs = Math.max(normalMs * 3, 15_000)) {
  return isTunneledAccess() ? tunnelMs : normalMs;
}
