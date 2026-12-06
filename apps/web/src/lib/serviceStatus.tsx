import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { get } from "./api";

export interface HealthState {
  ok: boolean;
  database: { configured: boolean; reachable: boolean | null };
  inference: {
    reachable: boolean; models_loaded?: string[]; queue_depth?: number; gpu?: any;
    native_available: boolean; detail?: string;
  };
  registry?: { models: number; with_weights: number };
  error?: string;
}

const Ctx = createContext<{ health: HealthState | null; reload: () => void }>({ health: null, reload: () => {} });

export function HealthProvider({ children }: { children: React.ReactNode }) {
  const [health, setHealth] = useState<HealthState | null>(null);
  const reload = useCallback(() => {
    get<HealthState>("/status").then(setHealth).catch((e) => setHealth({
      ok: false, database: { configured: false, reachable: null },
      inference: {
        reachable: false, native_available: false,
        detail: e.message === "backend_not_configured"
          ? "The Atlas API gateway is not connected to this deployment (set VITE_API_URL)."
          : (e.detail || e.message),
      },
    }));
  }, []);
  useEffect(() => { reload(); const t = setInterval(reload, 30_000); return () => clearInterval(t); }, [reload]);
  const value = useMemo(() => ({ health, reload }), [health, reload]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useHealth = () => useContext(Ctx);
