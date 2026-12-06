import React, { createContext, useCallback, useEffect, useMemo, useState } from "react";
import { get, post, tokenStore } from "./api";

export interface User {
  id: string; email: string; display_name?: string | null; role: "user" | "admin";
  tier: "free" | "plus" | "pro" | "enterprise"; email_verified?: boolean; custom_instructions?: string | null;
}

export interface BootstrapInfo {
  available: boolean;
  token_configured: boolean;
  note: string;
}

interface AuthCtx {
  user: User | null; loading: boolean; error: string | null;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string, displayName?: string) => Promise<{ devToken?: string; note?: string; bootstrap?: BootstrapInfo }>;
  logout: () => void;
  refresh: () => Promise<void>;
  setUser: (u: User | null) => void;
}

export const AuthContext = createContext<AuthCtx>({} as AuthCtx);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!tokenStore.get()) { setUser(null); setLoading(false); return; }
    try {
      const { user: u } = await get<{ user: User }>("/auth/me");
      setUser(u);
    } catch {
      tokenStore.clear(); setUser(null);
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const login = useCallback(async (email: string, password: string) => {
    setError(null);
    try {
      const r = await post<{ token: string; user: User }>("/auth/login", { email, password });
      tokenStore.set(r.token); setUser(r.user);
    } catch (e: any) {
      setError(e.detail || e.message);
      throw e;
    }
  }, []);

  const register = useCallback(async (email: string, password: string, displayName?: string) => {
    setError(null);
    try {
      const r = await post<{ token: string; user: User; dev_verification_token?: string; note?: string; bootstrap?: BootstrapInfo }>("/auth/register", {
        email, password, display_name: displayName,
      });
      tokenStore.set(r.token); setUser(r.user);
      return { devToken: r.dev_verification_token, note: r.note, bootstrap: r.bootstrap };
    } catch (e: any) {
      setError(e.detail || e.message);
      throw e;
    }
  }, []);

  const logout = useCallback(() => { tokenStore.clear(); setUser(null); }, []);

  const value = useMemo(() => ({ user, loading, error, login, register, logout, refresh, setUser }), [user, loading, error, login, register, logout, refresh]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
