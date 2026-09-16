import { useEffect, useState } from "react";
import {
  type AuthUser,
  getStoredUser,
  subscribeAuth,
} from "../lib/auth";

export function useAuth(): { user: AuthUser | null; token: string | null } {
  const [user, setU] = useState<AuthUser | null>(getStoredUser());

  useEffect(() => {
    return subscribeAuth(() => {
      setU(getStoredUser());
    });
  }, []);

  return { user, token: user ? "cookie-session" : null };
}
