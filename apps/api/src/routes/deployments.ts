import { Router } from "express";
import { db, dbConfigured } from "../lib/db.js";
import { requireAuth, type AuthedRequest } from "../lib/auth.js";
import { decryptJson } from "../lib/crypto.js";
import { providerFetch, type Credentials } from "../lib/integrations/client.js";
import { providerById } from "../lib/integrations/types.js";

const r = Router();
r.use(requireAuth);

async function vercelCreds(userId: string): Promise<Credentials | null> {
  if (!dbConfigured) return null;
  const { data } = await db().from("integrations").select("credentials").eq("user_id", userId).eq("provider", "vercel").single();
  if (!data?.credentials) return null;
  try { return decryptJson<Credentials>(data.credentials); } catch { return null; }
}

r.get("/", async (req: AuthedRequest, res) => {
  if (!dbConfigured) return res.status(503).json({ error: "database_unavailable" });
  const { data } = await db().from("deployments").select("*").eq("user_id", req.user!.id).order("created_at", { ascending: false }).limit(100);
  // Live Vercel deployments if connected
  let live: unknown = null;
  const creds = await vercelCreds(req.user!.id);
  if (creds) {
    const def = providerById("vercel")!;
    const out = await providerFetch(def, creds, "GET", "/v6/deployments?limit=20").catch(() => null);
    if (out && out.status === 200) live = out.body;
  }
  res.json({ deployments: data || [], vercel_live: live });
});

// Trigger a real Vercel deployment from a git repo (requires connected Vercel + confirmation).
r.post("/", async (req: AuthedRequest, res) => {
  if (!dbConfigured) return res.status(503).json({ error: "database_unavailable" });
  const creds = await vercelCreds(req.user!.id);
  if (!creds) return res.status(400).json({ error: "not_connected", detail: "Connect Vercel in Integrations first." });
  const { repo, ref = "main", target = "production", confirmed } = req.body || {};
  if (!repo) return res.status(400).json({ error: "invalid_input", detail: "repo (owner/name) is required." });
  if (!confirmed) return res.status(409).json({ error: "confirmation_required", detail: "Production deployments require explicit confirmation. Resend with confirmed: true." });
  const def = providerById("vercel")!;
  const out = await providerFetch(def, creds, "POST", "/v13/deployments", {
    name: String(repo).split("/").pop(), gitSource: { type: "github", repo: String(repo), ref: String(ref) }, target: String(target),
  });
  const body = out.body as any;
  const row = await db().from("deployments").insert({
    user_id: req.user!.id, provider: "vercel", project_ref: String(repo),
    external_id: body?.id || null, status: body?.readyState || "unknown", url: body?.url || null,
  }).select().single();
  res.status(out.status).json({ deployment: row.data, vercel: body });
});

r.get("/:id/logs", async (req: AuthedRequest, res) => {
  if (!dbConfigured) return res.status(503).json({ error: "database_unavailable" });
  const { data: row } = await db().from("deployments").select("*").eq("id", req.params.id).eq("user_id", req.user!.id).single();
  if (!row?.external_id) return res.status(404).json({ error: "not_found" });
  const creds = await vercelCreds(req.user!.id);
  if (!creds) return res.status(400).json({ error: "not_connected" });
  const def = providerById("vercel")!;
  const out = await providerFetch(def, creds, "GET", `/v2/deployments/${row.external_id}/builds`);
  res.status(out.status).json({ logs: out.body });
});

r.post("/:id/rollback", async (req: AuthedRequest, res) => {
  if (!dbConfigured) return res.status(503).json({ error: "database_unavailable" });
  const { data: row } = await db().from("deployments").select("*").eq("id", req.params.id).eq("user_id", req.user!.id).single();
  if (!row?.external_id) return res.status(404).json({ error: "not_found" });
  const creds = await vercelCreds(req.user!.id);
  if (!creds) return res.status(400).json({ error: "not_connected" });
  const def = providerById("vercel")!;
  const out = await providerFetch(def, creds, "POST", `/v13/deployments/${row.external_id}/rollback`, {});
  res.status(out.status).json({ rollback: out.body });
});

export default r;
