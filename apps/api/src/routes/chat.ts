import { Router } from "express";
import { db, dbConfigured, recordUsage, logError } from "../lib/db.js";
import { requireAuth, type AuthedRequest } from "../lib/auth.js";
import { getModel, selectableModels } from "../lib/registry.js";
import { inferenceChat, inferenceHealth } from "../lib/inference.js";
import { checkLimits } from "../lib/limits.js";

const r = Router();
r.use(requireAuth);

function needDb(res: any) {
  if (!dbConfigured) { res.status(503).json({ error: "database_unavailable" }); return true; }
  return false;
}
const MODEL_IDS = new Set(selectableModels().map((m) => m.id));

r.get("/conversations", async (req: AuthedRequest, res) => {
  if (needDb(res)) return;
  const { data } = await db().from("conversations").select("*")
    .eq("user_id", req.user!.id).order("updated_at", { ascending: false }).limit(200);
  res.json({ conversations: data || [] });
});

r.post("/conversations", async (req: AuthedRequest, res) => {
  if (needDb(res)) return;
  const { title, model_id } = req.body || {};
  const { data, error } = await db().from("conversations")
    .insert({ user_id: req.user!.id, title: title || "New conversation", model_id: MODEL_IDS.has(model_id) ? model_id : "atlas-5.0" })
    .select().single();
  if (error) return res.status(500).json({ error: "create_failed", detail: error.message });
  res.status(201).json({ conversation: data });
});

r.patch("/conversations/:id", async (req: AuthedRequest, res) => {
  if (needDb(res)) return;
  const { title, model_id } = req.body || {};
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (title !== undefined) patch.title = String(title);
  if (model_id !== undefined && MODEL_IDS.has(model_id)) patch.model_id = model_id;
  const { data, error } = await db().from("conversations").update(patch)
    .eq("id", req.params.id).eq("user_id", req.user!.id).select().single();
  if (error || !data) return res.status(404).json({ error: "not_found" });
  res.json({ conversation: data });
});

r.delete("/conversations/:id", async (req: AuthedRequest, res) => {
  if (needDb(res)) return;
  const { error } = await db().from("conversations").delete().eq("id", req.params.id).eq("user_id", req.user!.id);
  if (error) return res.status(500).json({ error: "delete_failed", detail: error.message });
  res.json({ ok: true });
});

r.get("/conversations/:id/messages", async (req: AuthedRequest, res) => {
  if (needDb(res)) return;
  const { data } = await db().from("messages").select("*")
    .eq("conversation_id", req.params.id).eq("user_id", req.user!.id).order("created_at", { ascending: true });
  res.json({ messages: data || [] });
});

r.get("/search", async (req: AuthedRequest, res) => {
  if (needDb(res)) return;
  const q = String(req.query.q || "").trim();
  if (!q) return res.json({ results: [] });
  const { data } = await db().from("messages").select("*,conversations!inner(title)")
    .eq("user_id", req.user!.id).ilike("content", `%${q}%`).order("created_at", { ascending: false }).limit(50);
  res.json({ results: data || [] });
});

// Regenerate: drop the last assistant message, then re-run the same turn by
// internally replaying the stored history through the shared completion path.

/** Shared completion core used by both POST /messages and POST /regenerate. */
async function runCompletion(opts: {
  req: AuthedRequest; res: any; conv: any; modelId: string;
  content: string; stream: boolean; maxTokens: number; temperature: number; persistUserMessage: boolean;
}) {
  const { req, res, conv, modelId, content, stream, maxTokens, temperature, persistUserMessage } = opts;
  const user = req.user!;
  const model = getModel(modelId);
  if (!model) { res.status(400).json({ error: "unknown_model" }); return; }

  // Admin enable/disable gate
  try {
    const { data: setting } = await db().from("model_settings").select("enabled").eq("model_id", modelId).single();
    if (setting && setting.enabled === false) {
      res.status(503).json({ error: "model_disabled", detail: `${model.display_name} is currently disabled by an administrator.` });
      return;
    }
  } catch { /* no setting row = enabled */ }

  const limit = await checkLimits(user.id, user.tier, "message");
  if (!limit.allowed) { res.status(429).json({ error: "usage_limit", detail: limit.reason, used: limit.used, limit: limit.limit }); return; }

  if (persistUserMessage) {
    await db().from("messages").insert({ conversation_id: conv.id, user_id: user.id, role: "user", content });
  }
  const { data: history } = await db().from("messages").select("role,content")
    .eq("conversation_id", conv.id).eq("user_id", user.id).order("created_at", { ascending: false }).limit(20);
  const { data: profile } = await db().from("profiles").select("custom_instructions").eq("id", user.id).single();
  const messages: { role: string; content: string }[] = [];
  if (profile?.custom_instructions) messages.push({ role: "system", content: profile.custom_instructions });
  messages.push(...(history || []).reverse());

  const started = Date.now();
  const controller = new AbortController();
  req.on("close", () => controller.abort()); // Stop generation

  let upstream: Response;
  try {
    upstream = await inferenceChat({ model: modelId, messages, stream: Boolean(stream), maxTokens, temperature, signal: controller.signal });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await recordUsage({ userId: user.id, modelId, kind: "chat", status: "error", error: msg, latencyMs: Date.now() - started });
    await logError("POST /chat", msg, user.id);
    res.status(503).json({ error: "native_inference_unavailable",
      detail: `Atlas inference service is unreachable (${msg}). Atlas never substitutes an external provider. Check /api/status.` });
    return;
  }

  if (!upstream.ok) {
    const body = await upstream.text().catch(() => "");
    await recordUsage({ userId: user.id, modelId, kind: "chat", status: "error", error: body.slice(0, 500), latencyMs: Date.now() - started });
    res.status(upstream.status);
    res.setHeader("Content-Type", upstream.headers.get("content-type") || "application/json");
    res.send(body);
    return;
  }

  if (!stream) {
    const body = await upstream.json() as any;
    const text = body?.choices?.[0]?.message?.content || "";
    const tokensIn = Math.ceil(messages.reduce((a, m) => a + m.content.length, 0) / 4);
    const tokensOut = Math.ceil(text.length / 4);
    await db().from("messages").insert({ conversation_id: conv.id, user_id: user.id, role: "assistant", content: text, model_id: modelId, tokens_in: tokensIn, tokens_out: tokensOut });
    await db().from("conversations").update({ updated_at: new Date().toISOString(), model_id: modelId }).eq("id", conv.id);
    await recordUsage({ userId: user.id, modelId, kind: "chat", tokensIn, tokensOut, latencyMs: Date.now() - started });
    res.json({ message: { role: "assistant", content: text, model_id: modelId }, usage: { tokens_in: tokensIn, tokens_out: tokensOut } });
    return;
  }

  // Stream SSE through, accumulating for persistence
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
  let full = "";
  try {
    const reader = upstream.body!.getReader();
    const decoder = new TextDecoder();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = decoder.decode(value, { stream: true });
      full += chunk;
      res.write(chunk);
    }
  } catch (e) {
    if (!controller.signal.aborted) await logError("POST /chat stream", String(e), user.id);
  }
  let text = "";
  for (const line of full.split("\n")) {
    if (!line.startsWith("data:")) continue;
    const payload = line.slice(5).trim();
    if (payload === "[DONE]") continue;
    try { text += JSON.parse(payload)?.choices?.[0]?.delta?.content || ""; } catch { /* ignore */ }
  }
  if (text) {
    const tokensIn = Math.ceil(messages.reduce((a, m) => a + m.content.length, 0) / 4);
    const tokensOut = Math.ceil(text.length / 4);
    await db().from("messages").insert({ conversation_id: conv.id, user_id: user.id, role: "assistant", content: text, model_id: modelId, tokens_in: tokensIn, tokens_out: tokensOut });
    await db().from("conversations").update({ updated_at: new Date().toISOString(), model_id: modelId }).eq("id", conv.id);
    await recordUsage({ userId: user.id, modelId, kind: "chat", tokensIn, tokensOut, latencyMs: Date.now() - started });
  }
  res.write("data: [DONE]\n\n");
  res.end();
}

// --- Chat completion (streaming SSE). Proxies ONLY to Atlas native inference. ---
r.post("/conversations/:id/messages", async (req: AuthedRequest, res) => {
  if (needDb(res)) return;
  const user = req.user!;
  const { content, model_id, stream = true, max_tokens = 1024, temperature = 0.7 } = req.body || {};
  if (!content || typeof content !== "string") return res.status(400).json({ error: "invalid_input", detail: "content is required." });

  const { data: conv } = await db().from("conversations").select("*").eq("id", req.params.id).eq("user_id", user.id).single();
  if (!conv) return res.status(404).json({ error: "not_found", detail: "Conversation not found." });
  const modelId = MODEL_IDS.has(model_id) ? model_id : conv.model_id;

  await runCompletion({ req, res, conv, modelId, content, stream: Boolean(stream), maxTokens: max_tokens, temperature, persistUserMessage: true });
});

r.post("/conversations/:id/regenerate", async (req: AuthedRequest, res) => {
  if (needDb(res)) return;
  const user = req.user!;
  const { data: conv } = await db().from("conversations").select("*").eq("id", req.params.id).eq("user_id", user.id).single();
  if (!conv) return res.status(404).json({ error: "not_found", detail: "Conversation not found." });

  const { data: last } = await db().from("messages").select("*")
    .eq("conversation_id", conv.id).eq("user_id", user.id)
    .order("created_at", { ascending: false }).limit(1).single();
  if (last?.role === "assistant") await db().from("messages").delete().eq("id", last.id);

  const { data: lastUser } = await db().from("messages").select("content,model_id")
    .eq("conversation_id", conv.id).eq("user_id", user.id).eq("role", "user")
    .order("created_at", { ascending: false }).limit(1).single();
  if (!lastUser) return res.status(400).json({ error: "nothing_to_regenerate", detail: "No user message to regenerate from." });

  const modelId = MODEL_IDS.has(lastUser.model_id) ? lastUser.model_id : conv.model_id;
  const { stream = true, max_tokens = 1024, temperature = 0.7 } = req.body || {};
  // persistUserMessage: false — the user turn already exists, we only replace the response.
  await runCompletion({ req, res, conv, modelId, content: lastUser.content, stream: Boolean(stream), maxTokens: max_tokens, temperature, persistUserMessage: false });
});

export default r;
