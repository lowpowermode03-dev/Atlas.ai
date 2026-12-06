import { useCallback, useEffect, useRef, useState } from "react";
import { get } from "./api";

/** Fetch-on-mount with manual refetch; never fires before auth is ready. */
export function useApi<T = any>(path: string | null, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [apiError, setApiError] = useState<unknown>(null);
  const [loading, setLoading] = useState(Boolean(path));
  const alive = useRef(true);

  const load = useCallback(async () => {
    if (!path) { setLoading(false); return; }
    setLoading(true); setError(null); setApiError(null);
    try {
      const d = await get<T>(path);
      if (alive.current) setData(d);
    } catch (e: any) {
      if (alive.current) { setError(e.detail || e.message || "Request failed"); setApiError(e); }
    } finally {
      if (alive.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, ...deps]);

  useEffect(() => {
    alive.current = true;
    void load();
    return () => { alive.current = false; };
  }, [load]);

  return { data, error, apiError, loading, reload: load, setData };
}
