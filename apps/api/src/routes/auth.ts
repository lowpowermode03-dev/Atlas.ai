import { Router } from "express";
import { randomBytes, createHash, randomUUID } from "node:crypto";
import { db, dbConfigured, dbErrorBody } from "../lib/db.js";
import { hashPassword, verifyPassword } from "../lib/crypto.js";
import { signToken, requireAuth, type AuthedRequest } from "../lib/auth.js";

const r = Router();
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const DEV_TOKENS = process.env.NODE_ENV === "development" || process.env.ALLOW_DEBUG_TOKENS === "true";

/**
 * First administrator bootstrap.
 *
 * A freshly provisioned database has no admin, which is unusable, and a public
 * "make me admin" endpoint would be an account takeover. So promotion requires
 * all three of: no admin exists yet, ATLAS_ADMIN_BOOTSTRAP_TOKEN is set on the
 * gateway (an operator-only secret), and the caller presents that token. It is
 * one-shot by construction: once an admin exists the path is closed for good.
 */
async function bootstrapState() {
  const { count, error } = await db().from("profiles").select("id", { count: "exact", head: true }).eq("role", "admin");
  if (error) return { known: false, admins: null as number | null, tokenSet: false };
  return { known: true, admins: count ?? 0, tokenSet: Boolean(process.env.ATLAS_ADMIN_BOOTSTRAP_TOKEN) };
}

function needDb(res: any) {
  if (!dbConfigured) { res.status(503).json({ error: "database_unavailable", detail: "Supabase is not configured on this deployment (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY)." }); return true; }
  return false;
}

r.post("/register", async (req, res) => {
  if (needDb(res)) return;
  const { email, password, display_name } = req.body || {};
  if (!email || !password || password.length < 8)
    return res.status(400).json({ error: "invalid_input", detail: "Email and a password of at least 8 characters are required." });
  const userId = randomUUID();
  const { data: profile, error } = await db().from("profiles")
    .insert({ id: userId, email: String(email).toLowerCase(), display_name: display_name || "" })
    .select().single();
  if (error) {
    const code = (error as any).code;
    if (code === "23505") return res.status(409).json({ error: "email_taken", detail: "An account with that email already exists." });
    const e = dbErrorBody(error);
    return res.status(e.status).json(e.body);
  }
  const { error: credErr } = await db().from("app_credentials")
    .insert({ user_id: profile.id, password_hash: hashPassword(String(password)) });
  if (credErr) {
    const e = dbErrorBody(credErr);
    return res.status(e.status).json(e.body);
  }
  // Email verification token (delivery requires SMTP config; token returned only in dev mode)
  const token = randomBytes(32).toString("hex");
  await db().from("email_verification_tokens").insert({
    user_id: profile.id, token_hash: sha(token), expires_at: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
  });
  const jwt = signToken({ sub: profile.id, email: profile.email, role: profile.role, tier: profile.tier });
  // Tell the client the truth about the two things it cannot infer: whether mail
  // was actually sent, and whether this deployment still has no administrator.
  const bs = await bootstrapState();
  const bootstrapNote = bs.known && bs.admins === 0
    ? (bs.tokenSet
      ? "This deployment has no administrator yet. If you operate it, claim the admin role with your ATLAS_ADMIN_BOOTSTRAP_TOKEN."
      : "This deployment has no administrator yet, and ATLAS_ADMIN_BOOTSTRAP_TOKEN is not set, so no account can become admin until an operator sets it.")
    : undefined;
  res.status(201).json({ token: jwt, user: { id: profile.id, email: profile.email, role: profile.role, tier: profile.tier },
    ...(DEV_TOKENS ? { dev_verification_token: token } : {}),
    ...(bootstrapNote ? { bootstrap: { available: bs.admins === 0, token_configured: bs.tokenSet, note: bootstrapNote } } : {}),
    note: DEV_TOKENS ? undefined : "Email verification is not configured on this deployment (SMTP is unset), so no mail was sent. Your account works; email verification stays pending." });
});

/**
 * Claim the first administrator role. Requires an empty admin table and the
 * operator's bootstrap token; fails closed in every other situation.
 */
r.post("/claim-admin", requireAuth, async (req: AuthedRequest, res) => {
  if (needDb(res)) return;
  const { token } = req.body || {};
  const expected = process.env.ATLAS_ADMIN_BOOTSTRAP_TOKEN;
  if (!expected) return res.status(403).json({ error: "bootstrap_disabled", detail: "ATLAS_ADMIN_BOOTSTRAP_TOKEN is not set on this gateway, so no first administrator can be claimed. Set it, then retry." });
  const { count } = await db().from("profiles").select("id", { count: "exact", head: true }).eq("role", "admin");
  if ((count ?? 0) > 0) return res.status(409).json({ error: "admin_exists", detail: "An administrator already exists. Ask one to grant you the role from the admin console." });
  if (!token || String(token) !== expected) return res.status(403).json({ error: "invalid_token", detail: "The bootstrap token does not match this gateway's ATLAS_ADMIN_BOOTSTRAP_TOKEN." });
  const { data, error } = await db().from("profiles").update({ role: "admin" }).eq("id", req.user!.id).select().single();
  if (error) return res.status(500).json({ error: "update_failed", detail: error.message });
  // The role lives in the JWT, so hand back a fresh one rather than letting the
  // client keep a token that still says member.
  const jwt = signToken({ sub: data.id, email: data.email, role: data.role, tier: data.tier });
  res.json({ ok: true, token: jwt, user: { id: data.id, email: data.email, role: data.role, tier: data.tier } });
});

r.post("/login", async (req, res) => {
  if (needDb(res)) return;
  const { email, password } = req.body || {};
  if (!email || !password) return res.status(400).json({ error: "invalid_input" });
  const { data: profile } = await db().from("profiles").select("*").eq("email", String(email).toLowerCase()).single();
  if (!profile) return res.status(401).json({ error: "invalid_credentials", detail: "Invalid email or password." });
  const { data: cred } = await db().from("app_credentials").select("password_hash").eq("user_id", profile.id).single();
  if (!cred || !verifyPassword(String(password), cred.password_hash))
    return res.status(401).json({ error: "invalid_credentials", detail: "Invalid email or password." });
  const jwt = signToken({ sub: profile.id, email: profile.email, role: profile.role, tier: profile.tier });
  res.json({ token: jwt, user: { id: profile.id, email: profile.email, role: profile.role, tier: profile.tier, email_verified: profile.email_verified } });
});

r.get("/me", requireAuth, async (req: AuthedRequest, res) => {
  if (needDb(res)) return;
  const { data } = await db().from("profiles").select("*").eq("id", req.user!.id).single();
  if (!data) return res.status(404).json({ error: "not_found" });
  res.json({ user: data });
});

r.patch("/me", requireAuth, async (req: AuthedRequest, res) => {
  if (needDb(res)) return;
  const { display_name, custom_instructions } = req.body || {};
  const patch: Record<string, unknown> = {};
  if (display_name !== undefined) patch.display_name = String(display_name);
  if (custom_instructions !== undefined) patch.custom_instructions = String(custom_instructions);
  const { data, error } = await db().from("profiles").update(patch).eq("id", req.user!.id).select().single();
  if (error) return res.status(500).json({ error: "update_failed", detail: error.message });
  res.json({ user: data });
});

r.post("/verify-email", async (req, res) => {
  if (needDb(res)) return;
  const { token } = req.body || {};
  if (!token) return res.status(400).json({ error: "invalid_input" });
  const { data: row } = await db().from("email_verification_tokens")
    .select("*").eq("token_hash", sha(String(token))).is("used_at", null).single();
  if (!row || new Date(row.expires_at) < new Date()) return res.status(400).json({ error: "invalid_token", detail: "Token invalid or expired." });
  await db().from("email_verification_tokens").update({ used_at: new Date().toISOString() }).eq("id", row.id);
  await db().from("profiles").update({ email_verified: true }).eq("id", row.user_id);
  res.json({ ok: true });
});

r.post("/forgot-password", async (req, res) => {
  if (needDb(res)) return;
  const { email } = req.body || {};
  const { data: profile } = email ? await db().from("profiles").select("id").eq("email", String(email).toLowerCase()).single() : { data: null };
  // Always respond the same way to avoid account enumeration.
  if (profile) {
    const token = randomBytes(32).toString("hex");
    await db().from("password_reset_tokens").insert({
      user_id: profile.id, token_hash: sha(token), expires_at: new Date(Date.now() + 3600 * 1000).toISOString(),
    });
    if (DEV_TOKENS) return res.json({ ok: true, dev_reset_token: token });
  }
  res.json({ ok: true, note: DEV_TOKENS ? undefined : "If an account exists for that email, a reset token was generated. Configure SMTP to deliver it (docs/DEPLOYMENT.md)." });
});

r.post("/reset-password", async (req, res) => {
  if (needDb(res)) return;
  const { token, password } = req.body || {};
  if (!token || !password || password.length < 8) return res.status(400).json({ error: "invalid_input" });
  const { data: row } = await db().from("password_reset_tokens")
    .select("*").eq("token_hash", sha(String(token))).is("used_at", null).single();
  if (!row || new Date(row.expires_at) < new Date()) return res.status(400).json({ error: "invalid_token" });
  await db().from("password_reset_tokens").update({ used_at: new Date().toISOString() }).eq("id", row.id);
  await db().from("app_credentials").update({ password_hash: hashPassword(String(password)) }).eq("user_id", row.user_id);
  res.json({ ok: true });
});

r.delete("/me", requireAuth, async (req: AuthedRequest, res) => {
  if (needDb(res)) return;
  // Cascade deletes conversations/messages/projects/files/agent sessions/integrations/deployments.
  const { error } = await db().from("profiles").delete().eq("id", req.user!.id);
  if (error) return res.status(500).json({ error: "delete_failed", detail: error.message });
  res.json({ ok: true, detail: "Account and all associated data deleted." });
});

export default r;
