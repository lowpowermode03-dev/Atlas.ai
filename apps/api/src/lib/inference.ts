// Client for the internal Atlas inference service.
// The gateway is the ONLY public path to inference. No external provider fallback exists here.

// The inference service is a separate host/container. There is deliberately no
// silent localhost default in production: if INFERENCE_URL is unset on a
// deployed gateway, the honest answer is "not configured", not a connection
// attempt against a loopback address that could never exist in that environment.
const RAW_BASE = process.env.INFERENCE_URL || (process.env.NODE_ENV === "production" ? "" : "http://localhost:8000");
const BASE = RAW_BASE.replace(/\/$/, "");
const CONFIGURED = BASE.length > 0;

/** Whether this gateway even has an inference host to talk to. */
export const inferenceConfigured = CONFIGURED;
const TOKEN = process.env.ATLAS_INTERNAL_TOKEN || "";

export interface InferenceHealth {
  status: string; models_loaded: string[]; native_inference_available: boolean;
  queue_depth: number; inflight: number; requests_total: number; errors_total: number;
  gpu?: unknown; uptime_s?: number; last_error?: string | null; note?: string;
  [k: string]: unknown;
}

// "Not configured" is deliberately not reported as "unreachable": nothing was
// attempted, so claiming a failed connection would be false. It gets its own
// status so every surface can say exactly one true thing.
const NOT_CONFIGURED: InferenceHealth = {
  status: "not_configured", models_loaded: [], native_inference_available: false,
  queue_depth: 0, inflight: 0, requests_total: 0, errors_total: 0,
  note: "No inference host is configured for this gateway (INFERENCE_URL is unset). Atlas has no GPU capacity attached, so generation is unavailable. Atlas never substitutes an external provider.",
};

export async function inferenceHealth(): Promise<InferenceHealth> {
  if (!CONFIGURED) return NOT_CONFIGURED;
  try {
    const r = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(5000) });
    return (await r.json()) as InferenceHealth;
  } catch (e) {
    return { status: "unreachable", models_loaded: [], native_inference_available: false,
             queue_depth: 0, inflight: 0, requests_total: 0, errors_total: 0,
             note: CONFIGURED
               ? `Atlas inference service unreachable at ${BASE} (${e instanceof Error ? e.message : String(e)}). Start services/inference/server.py on GPU infrastructure. Atlas never substitutes an external provider.`
               : "No inference host is configured for this gateway (INFERENCE_URL is unset). Atlas has no GPU capacity attached, so generation is unavailable. Atlas never substitutes an external provider." };
  }
}

export async function inferenceLoad(modelId: string, checkpointPath: string, quantization?: string) {
  const r = await fetch(`${BASE}/admin/load`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Atlas-Internal-Token": TOKEN },
    body: JSON.stringify({ model_id: modelId, checkpoint_path: checkpointPath, quantization }),
    signal: AbortSignal.timeout(120000),
  });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
export async function inferenceUnload(modelId: string) {
  const r = await fetch(`${BASE}/admin/unload`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Atlas-Internal-Token": TOKEN },
    body: JSON.stringify({ model_id: modelId }),
    signal: AbortSignal.timeout(15000),
  });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}

export interface ChatMessage { role: string; content: string }
export async function inferenceChat(opts: {
  model: string; messages: ChatMessage[]; stream: boolean; maxTokens?: number; temperature?: number;
  signal?: AbortSignal;
}): Promise<Response> {
  return fetch(`${BASE}/v1/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Atlas-Internal-Token": TOKEN },
    body: JSON.stringify({
      model: opts.model, messages: opts.messages, stream: opts.stream,
      max_tokens: opts.maxTokens ?? 1024, temperature: opts.temperature ?? 0.7,
    }),
    signal: opts.signal,
  });
}
