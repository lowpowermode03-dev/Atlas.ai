// Thin typed API client. All requests are relative (/api/...) so the Vite dev
// proxy and production reverse proxy handle them — no localhost references.

export class ApiError extends Error {
  status: number; detail?: string; code?: string;
  constructor(status: number, message: string, detail?: string, code?: string) {
    super(message); this.status = status; this.detail = detail; this.code = code;
  }
}

// When VITE_API_URL is set (e.g. the separately hosted gateway), all requests
// go there. Otherwise requests are relative and a same-origin proxy is
// expected (see docs/DEPLOYMENT.md). Empty = same origin.
export const API_BASE = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");

/**
 * True when requests have a real destination to go to. Same-origin is the normal
 * case: Vercel serves the SPA and the API function from one origin. A separate
 * gateway is used only when VITE_API_URL names one.
 *
 * This is deliberately not an error state. Whether the gateway is actually
 * reachable is answered by the gateway itself (GET /api/status) and surfaced by
 * serviceStatus — never assumed from build-time configuration.
 */
export const apiConfigured = true;

const TOKEN_KEY = "atlas.token";
export const tokenStore = {
  get: () => localStorage.getItem(TOKEN_KEY),
  set: (t: string) => localStorage.setItem(TOKEN_KEY, t),
  clear: () => localStorage.removeItem(TOKEN_KEY),
};

export async function api<T = any>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = { ...(init.headers as Record<string, string>) };
  if (init.body && !(init.body instanceof FormData)) headers["content-type"] = "application/json";
  const token = tokenStore.get();
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(`${API_BASE}/api${path}`, { ...init, headers });
  const text = await res.text();
  let body: any = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  if (!res.ok) {
    const notDeployed = res.status === 404 && typeof body === "string" && /<!DOCTYPE|<html/i.test(body);
    const message = notDeployed
      ? "backend_not_configured"
      : (body?.error || `Request failed (${res.status})`);
    const detail = notDeployed
      ? "The Atlas API gateway is not reachable from this deployment. Set VITE_API_URL to your gateway URL (see docs/DEPLOYMENT.md) — model metadata and status are served by the API, not the static bundle."
      : body?.detail;
    throw new ApiError(res.status, message, detail, body?.error);
  }
  return body as T;
}

export const get = <T = any>(p: string) => api<T>(p);
export const post = <T = any>(p: string, body?: unknown) => api<T>(p, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) });
export const patch = <T = any>(p: string, body?: unknown) => api<T>(p, { method: "PATCH", body: JSON.stringify(body) });
export const put = <T = any>(p: string, body?: unknown) => api<T>(p, { method: "PUT", body: JSON.stringify(body) });
export const del = <T = any>(p: string) => api<T>(p, { method: "DELETE" });

/** Open an SSE POST stream and dispatch decoded text deltas. */
export async function streamPost(
  path: string,
  body: unknown,
  handlers: { onDelta: (t: string) => void; onDone: () => void; onError: (e: Error) => void },
  signal?: AbortSignal,
): Promise<void> {
  const headers: Record<string, string> = { "content-type": "application/json", accept: "text/event-stream" };
  const token = tokenStore.get();
  if (token) headers.authorization = `Bearer ${token}`;
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/api${path}`, { method: "POST", headers, body: JSON.stringify(body), signal });
  } catch (e) {
    if ((e as Error).name === "AbortError") { handlers.onDone(); return; }
    handlers.onError(e as Error); return;
  }
  if (!res.ok) {
    const text = await res.text();
    let msg = `Request failed (${res.status})`;
    try { const j = JSON.parse(text); msg = j.detail || j.error || msg; } catch { /* keep */ }
    handlers.onError(new ApiError(res.status, msg)); return;
  }
  const reader = res.body?.getReader();
  if (!reader) { handlers.onError(new Error("Streaming not supported by this browser")); return; }
  const decoder = new TextDecoder();
  let buf = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const parts = buf.split("\n\n");
      buf = parts.pop() || "";
      for (const part of parts) {
        for (const line of part.split("\n")) {
          if (!line.startsWith("data:")) continue;
          const payload = line.slice(5).trim();
          if (payload === "[DONE]") continue;
          try {
            const j = JSON.parse(payload);
            const delta = j?.choices?.[0]?.delta?.content;
            if (typeof delta === "string" && delta) handlers.onDelta(delta);
          } catch { /* ignore keepalives */ }
        }
      }
    }
  } catch (e) {
    if ((e as Error).name !== "AbortError") handlers.onError(e as Error);
  } finally {
    handlers.onDone();
  }
}
