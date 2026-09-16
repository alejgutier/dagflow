/**
 * Authentication helpers.
 *
 * The primary session is now stored by the backend in an HttpOnly/SameSite
 * cookie. localStorage only keeps a non-sensitive user snapshot for UI state.
 */
const LEGACY_TOKEN_KEY = "dagflow_token";
const USER_KEY = "dagflow_user";

export interface AuthUser {
  id: number;
  email: string;
  username: string;
  full_name: string | null;
  role: "user" | "admin" | "super_admin" | string;
  is_active: boolean;
  is_superuser: boolean;
  created_at: string;
  last_login_at: string | null;
  last_session_revoked_at: string | null;
}

const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((cb) => cb());
}

export function getToken(): string | null {
  return null;
}

export function setToken(_token?: string | null) {
  localStorage.removeItem(LEGACY_TOKEN_KEY);
}

export function clearAuth() {
  localStorage.removeItem(LEGACY_TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
  notify();
}

export function getStoredUser(): AuthUser | null {
  const raw = localStorage.getItem(USER_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as AuthUser;
  } catch {
    return null;
  }
}

export function setStoredUser(user: AuthUser) {
  localStorage.setItem(USER_KEY, JSON.stringify(user));
  notify();
}

export function isAuthenticated(): boolean {
  return Boolean(getStoredUser());
}

export function subscribeAuth(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}
