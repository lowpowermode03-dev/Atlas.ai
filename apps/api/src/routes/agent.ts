import { Router } from "express";
import { db, dbConfigured, recordUsage, logError } from "../lib/db.js";
import { requireAuth, type AuthedRequest } from "../lib/auth.js";
import { checkLimits } from "../lib/limits.js";
import { runAgent, resolveConfirmation, MODES, type AgentMode } from "../agent/runner.js";

const r = Router();
r.use(requireAuth);

r.get("/sessions", async (req: AuthedRequest, res) => {
  if (!dbConfigured) return res.status(503).json({ error: "database_unavailable" });
  const { data } = await db().from("agent_sessions").select("*").eq("user_id", req.user!.id)
    .order("created_at", { ascending: false }).limit(100);
  res.json({ sessions: data || [] });
});

r.post("/sessions/:id/confirm", async (req: AuthedRequest, res) => {
  if (!dbConfigured) return res.status(503).json({ error: "database_unavailable" });
  const { approved } = req.body || {};
  const ok = resolveConfirmation(req.params.id, Boolean(approved));
  res.json({ ok, detail: ok ? (approved ? "Approved." : "Rejected.") : "No pending confirmation for this session." });
});

// Run an agent session over SSE. Long-running: inspect -> plan -> edit -> review -> summary.
r.post("/sessions", async (req: AuthedRequest, res) => {
  if (!dbConfigured) return res.status(503).json({ error: "database_unavailable" });
  const user = req.user!;
  const { project_id, mode = "agent", task, model = "atlas-codex" } = req.body || {};
  if (!project_id || !task) return res.status(400).json({ error: "invalid_input", detail: "project_id and task are required." });
  if (!MODES.includes(mode)) return res.status(400).json({ error: "invalid_mode", detail: `Modes: ${MODES.join(", ")}` });

  const { data: project } = await db().from("projects").select("id").eq("id", project_id).eq("user_id", user.id).single();
  if (!project) return res.status(404).json({ error: "not_found", detail: "Project not found." });

  const limit = await checkLimits(user.id, user.tier, "agent");
  if (!limit.allowed) return res.status(429).json({ error: "usage_limit", detail: limit.reason });

  const { data: session } = await db().from("agent_sessions")
    .insert({ user_id: user.id, project_id, mode, status: "running" }).select().single();
  const started = Date.now();

  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
  const log: unknown[] = [];
  const emit = (e: any) => { log.push(e); res.write(`data: ${JSON.stringify(e)}\n\n`); };
  try {
    const out = await runAgent({ sessionId: session.id, userId: user.id, projectId: project_id, mode: mode as AgentMode, task: String(task), model: String(model), emit });
    await db().from("agent_sessions").update({ status: out.status, log }).eq("id", session.id);
    await recordUsage({ userId: user.id, modelId: model, kind: "agent", agentSeconds: Math.round((Date.now() - started) / 1000) });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    emit({ type: "error", message: msg });
    await db().from("agent_sessions").update({ status: "failed", log }).eq("id", session.id);
    await recordUsage({ userId: user.id, modelId: model, kind: "agent", status: "error", error: msg, agentSeconds: Math.round((Date.now() - started) / 1000) });
    await logError("POST /agent/sessions", msg, user.id);
  }
  res.write("data: [DONE]\n\n");
  res.end();
});

export default r;
