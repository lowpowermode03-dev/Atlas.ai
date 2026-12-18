// Atlas 5.0 public chat endpoint. The xAI credential stays server-side.
const MODEL = process.env.ATLAS_GROK_MODEL || "grok-4.7";
const WINDOW_MS = 60_000;
const MAX_REQUESTS = Number(process.env.ATLAS_RATE_LIMIT || 12);
const buckets = new Map();

function sendError(res, status, error) {
  return res.status(status).json({ error });
}
function allowRequest(ip) {
  const now = Date.now();
  const entry = buckets.get(ip);
  if (!entry || now - entry.start >= WINDOW_MS) {
    buckets.set(ip, { start: now, count: 1 });
    return true;
  }
  if (entry.count >= MAX_REQUESTS) return false;
  entry.count += 1;
  return true;
}

export const config = { api: { bodyParser: { sizeLimit: "128kb" } } };
export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return sendError(res, 405, "method_not_allowed");
  }
  const key = process.env.XAI_API_KEY;
  if (!key) return sendError(res, 503, "Atlas is not configured yet. Add XAI_API_KEY to the Vercel environment variables.");
  const ip = String(req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "unknown").split(",")[0].trim();
  if (!allowRequest(ip)) return sendError(res, 429, "Too many requests. Please wait a minute and try again.");
  const body = req.body || {};
  if (!Array.isArray(body.messages) || body.messages.length === 0 || body.messages.length > 40) return sendError(res, 400, "messages must contain between 1 and 40 turns.");
  const messages = [];
  const instructions = typeof body.instructions === "string" ? body.instructions.slice(0, 4000).trim() : "";
  messages.push({ role: "system", content: [
    "You are Atlas 5.0, a capable, clear, honest AI assistant.",
    "You are powered by an xAI Grok model. Do not claim to be a separately trained Atlas foundation model.",
    "Be useful, accurate, direct, and transparent about uncertainty. For coding, provide complete working solutions and explain important tradeoffs.",
    instructions ? "User preferences: " + instructions : ""
  ].filter(Boolean).join("\n\n") });
  for (const m of body.messages) {
    if (!m || !["user", "assistant"].includes(m.role) || typeof m.content !== "string") continue;
    if (m.content.length > 40000) return sendError(res, 413, "A message is too large.");
    messages.push({ role: m.role, content: m.content });
  }
  if (!messages.some(m => m.role === "user")) return sendError(res, 400, "At least one user message is required.");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 55_000);
  res.on("close", () => controller.abort());
  try {
    const upstream = await fetch("https://api.grok.com/v1/responses", {
      method: "POST",
      headers: { "Authorization": `Bearer ${key}`, "Content-Type": "application/json", "Accept": "text/event-stream" },
      body: JSON.stringify({
        model: MODEL, input: messages, stream: true, store: false, temperature: 0.7,
        max_output_tokens: 4096
      }),
      signal: controller.signal
    });
    if (!upstream.ok) {
      const detail = await upstream.text().catch(() => "");
      console.error("[atlas-grok]", upstream.status, detail.slice(0, 1000));
      return sendError(res, upstream.status >= 500 ? 502 : upstream.status, "The Grok service could not complete this request. Check your xAI API account and try again.");
    }
    res.statusCode = 200;
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    const reader = upstream.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (res.destroyed) break;
      res.write(Buffer.from(value));
    }
    if (!res.destroyed) res.end();
  } catch (error) {
    if (!controller.signal.aborted) {
      console.error("[atlas-grok]", error);
      if (!res.headersSent) sendError(res, 502, "Unable to reach the Grok API. Please try again.");
      else if (!res.destroyed) res.end();
    }
  } finally {
    clearTimeout(timeout);
  }
}
