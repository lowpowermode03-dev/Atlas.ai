import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { get } from "./api";

export interface HealthState {
  ok: boolean;
  database: { configured: boolean; reachable: boolean | null };
  inference: {
    configured?: boolean; status?: string; reachable: boolean; models_loaded?: string[];
    queue_depth?: number; gpu?: any; native_available: boolean; detail?: string;
  };
  registry?: { models: number; with_weights: number };
  error?: string;
}

/**
 * One sentence for "no inference capacity on this deployment". Three distinct
 * situations get three distinct sentences, because "the service is down" and
 * "we never configured a service" are not the same fact and implying the first
 * when the second is true reads like an outage that never happened.
 */
export function inferenceHeadline(inf?: {
  configured?: boolean; reachable?: boolean; native_available?: boolean;
} | null): string {
  if (!inf) return "Inference status is unknown — the gateway has not answered yet.";
  if (inf.native_available) return "Atlas native inference is online and serving a loaded checkpoint.";
  if (inf.configured === false) {
    return "This deployment has no inference host attached, so generation is unavailable. " +
      "The platform is fully operable for accounts, projects, repositories and integrations; " +
      "model inference begins the moment a GPU host with a trained checkpoint is connected.";
  }
  if (inf.reachable) {
    return "The Atlas inference service is reachable, but no Atlas checkpoint is loaded, so generation is disabled.";
  }
  return "The Atlas inference service is configured but not answering. Chat and Codex generation will fail until it recovers.";
}

export const NO_EXTERNAL_FALLBACK =
  "Atlas never substitutes an external AI provider for its own models.";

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
