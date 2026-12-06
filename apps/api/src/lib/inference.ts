// Client for the internal Atlas inference service.
// The gateway is the ONLY public path to inference. No external provider fallback exists here.

const BASE = (process.env.INFERENCE_URL || "http://localhost:8000").replace(/\/$/, "");
const TOKEN = process.env.ATLAS_INTERNAL_TOKEN || "";

export interface InferenceHealth {
  status: string; models_loaded: string[]; native_inference_available: boolean;
  queue_depth: number; inflight: number; requests_total: number; errors_total: number;
  gpu?: unknown; uptime_s?: number; last_error?: string | null; note?: string;
  [k: string]: unknown;
}

export async function inferenceHealth(): Promise<InferenceHealth> {
  try {
    const r = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(5000) });
    return (await r.json()) as InferenceHealth;
  } catch (e) {
    return { status: "unreachable", models_loaded: [], native_inference_available: false,
             queue_depth: 0, inflight: 0, requests_total: 0, errors_total: 0,
             note: `Atlas inference service unreachable at ${BASE} (${e instanceof Error ? e.message : String(e)}). Start services/inference/server.py on GPU infrastructure. Atlas never substitutes an external provider.` };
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
