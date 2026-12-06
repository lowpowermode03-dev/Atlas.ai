import { Router } from "express";
import { db, dbConfigured } from "../lib/db.js";
import { requireAuth, requireAdmin, type AuthedRequest } from "../lib/auth.js";
import { inferenceHealth } from "../lib/inference.js";
import { loadRegistry } from "../lib/registry.js";
import { getTierLimits } from "../lib/limits.js";

const r = Router();
r.use(requireAuth, requireAdmin);

function needDb(res: any) { if (!dbConfigured) { res.status(503).json({ error: "database_unavailable" }); return true; } return false; }

// Real aggregates from usage_events / profiles / deployments / error_log.
r.get("/stats", async (_req, res) => {
  if (needDb(res)) return;
  const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const since7 = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString();
  const [{ count: totalUsers }, { count: activeUsers }] = await Promise.all([
    db().from("profiles").select("id", { count: "exact", head: true }),
    db().from("usage_events").select("user_id", { count: "exact", head: true }).gte("created_at", since7),
  ]);
  const { data: usage } = await db().from("usage_events").select("model_id,kind,tokens_in,tokens_out,latency_ms,status,agent_seconds,repo_ops").gte("created_at", since7);
  const rows = usage || [];
  const byModel: Record<string, { requests: number; tokens_in: number; tokens_out: number }> = {};
  let tokensIn = 0, tokensOut = 0, errors = 0, latencySum = 0, latencyN = 0, agentSeconds = 0, repoOps = 0;
  for (const u of rows) {
    const m = u.model_id || "unknown";
    byModel[m] = byModel[m] || { requests: 0, tokens_in: 0, tokens_out: 0 };
    byModel[m].requests++; byModel[m].tokens_in += u.tokens_in || 0; byModel[m].tokens_out += u.tokens_out || 0;
    tokensIn += u.tokens_in || 0; tokensOut += u.tokens_out || 0;
    if (u.status === "error") errors++;
    if (u.latency_ms) { latencySum += u.latency_ms; latencyN++; }
    agentSeconds += Number(u.agent_seconds || 0); repoOps += u.repo_ops || 0;
  }
  const { data: deployments } = await db().from("deployments").select("provider,status,created_at").order("created_at", { ascending: false }).limit(50);
  const { data: integrations } = await db().from("integrations").select("provider,status").limit(500);
  const { data: errorsLog } = await db().from("error_log").select("*").order("created_at", { ascending: false }).limit(50);
  const { data: modelSettings } = await db().from("model_settings").select("*");
  const health = await inferenceHealth();
  const reg = loadRegistry();

  // Infrastructure cost: only if rates are configured; otherwise honestly null.
  const rateIn = Number(process.env.COST_PER_1M_INPUT_TOKENS || 0);
  const rateOut = Number(process.env.COST_PER_1M_OUTPUT_TOKENS || 0);
  const cost = rateIn || rateOut ? { input_usd: (tokensIn / 1e6) * rateIn, output_usd: (tokensOut / 1e6) * rateOut, window: "7d" } : null;

  res.json({
    users: { total: totalUsers || 0, active_7d: activeUsers || 0 },
    usage_7d: { requests: rows.length, tokens_in: tokensIn, tokens_out: tokensOut, errors, error_rate: rows.length ? errors / rows.length : 0,
                avg_latency_ms: latencyN ? Math.round(latencySum / latencyN) : null, agent_seconds: agentSeconds, repo_ops: repoOps, by_model: byModel },
    inference: health,
    gpu: health.gpu || null,
    models: reg.models.map((m) => ({ id: m.id, display_name: m.display_name, status: m.status, weights_present: m.weights_present,
                                     serving_now: (health.models_loaded || []).includes(m.id),
                                     enabled: (modelSettings || []).find((s: any) => s.model_id === m.id)?.enabled !== false,
                                     total_params_computed: m.total_params_computed, release_history: m.release_history })),
    deployments: deployments || [],
    integrations: integrations || [],
    errors: errorsLog || [],
    cost_usd_7d: cost,
    cost_note: cost ? null : "Set COST_PER_1M_INPUT_TOKENS / COST_PER_1M_OUTPUT_TOKENS to compute infrastructure cost from real usage.",
  });
});

r.get("/users", async (_req, res) => {
  if (needDb(res)) return;
  const { data } = await db().from("profiles").select("id,email,display_name,role,tier,email_verified,created_at").order("created_at", { ascending: false }).limit(500);
  res.json({ users: data || [] });
});

r.patch("/users/:id", async (req, res) => {
  if (needDb(res)) return;
  const { role, tier } = req.body || {};
  const patch: Record<string, unknown> = {};
  if (role !== undefined) {
    if (!["user", "admin"].includes(role)) return res.status(400).json({ error: "invalid_role" });
    patch.role = role;
  }
  if (tier !== undefined) {
    if (!["free", "plus", "pro", "enterprise"].includes(tier)) return res.status(400).json({ error: "invalid_tier" });
    patch.tier = tier;
  }
  const { data, error } = await db().from("profiles").update(patch).eq("id", req.params.id).select().single();
  if (error) return res.status(500).json({ error: "update_failed", detail: error.message });
  res.json({ user: data });
});

r.get("/tiers", async (_req, res) => {
  if (needDb(res)) return;
  const { data } = await db().from("tiers").select("*");
  res.json({ tiers: data || [] });
});
r.put("/tiers/:id", async (req, res) => {
  if (needDb(res)) return;
  const { limits } = req.body || {};
  if (!limits || typeof limits !== "object") return res.status(400).json({ error: "invalid_input", detail: "limits object is required." });
  const { data, error } = await db().from("tiers").upsert({ id: req.params.id, limits }).select().single();
  if (error) return res.status(500).json({ error: "update_failed", detail: error.message });
  res.json({ tier: data, effective: await getTierLimits(req.params.id) });
});

r.get("/releases", async (_req, res) => {
  if (needDb(res)) return;
  const { data } = await db().from("releases").select("*").order("published_at", { ascending: false });
  res.json({ releases: data || [] });
});
r.post("/releases", async (req: AuthedRequest, res) => {
  if (needDb(res)) return;
  const { title, notes, model_id } = req.body || {};
  if (!title) return res.status(400).json({ error: "invalid_input", detail: "title is required." });
  const { data, error } = await db().from("releases").insert({ title: String(title), notes: notes || "", model_id: model_id || null, published_by: req.user!.id }).select().single();
  if (error) return res.status(500).json({ error: "publish_failed", detail: error.message });
  res.status(201).json({ release: data });
});

export default r;
