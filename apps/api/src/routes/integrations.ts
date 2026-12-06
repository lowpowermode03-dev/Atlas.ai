import { Router } from "express";
import { randomBytes } from "node:crypto";
import { db, dbConfigured, recordUsage } from "../lib/db.js";
import { requireAuth, type AuthedRequest } from "../lib/auth.js";
import { encryptJson, decryptJson, credentialsEncryptionReady } from "../lib/crypto.js";
import { PROVIDERS, providerById } from "../lib/integrations/types.js";
import { validateCredentials, providerFetch, type Credentials } from "../lib/integrations/client.js";
import { github } from "../lib/integrations/github.js";

const r = Router();
r.use(requireAuth);

async function getCreds(userId: string, provider: string): Promise<Credentials | null> {
  const { data } = await db().from("integrations").select("credentials").eq("user_id", userId).eq("provider", provider).single();
  if (!data?.credentials) return null;
  try { return decryptJson<Credentials>(data.credentials); } catch { return null; }
}

r.get("/", async (req: AuthedRequest, res) => {
  if (!dbConfigured) return res.status(503).json({ error: "database_unavailable" });
  const { data: mine } = await db().from("integrations").select("provider,status,metadata,created_at").eq("user_id", req.user!.id);
  const connected = new Map((mine || []).map((m: any) => [m.provider, m]));
  res.json({
    providers: PROVIDERS.map((p) => ({
      id: p.id, name: p.name, category: p.category, description: p.description,
      auth: p.auth, docs_url: p.docsUrl, credential_fields: p.credentialFields,
      connected: connected.has(p.id), status: connected.get(p.id)?.status || null,
    })),
  });
});

// Connect: validate credentials against the provider's official API, then store encrypted.
r.post("/connect", async (req: AuthedRequest, res) => {
  if (!dbConfigured) return res.status(503).json({ error: "database_unavailable" });
  if (!credentialsEncryptionReady()) return res.status(503).json({ error: "encryption_not_configured", detail: "Set TOKEN_ENCRYPTION_KEY (32 bytes base64) on the server before connecting integrations." });
  const { provider, credentials } = req.body || {};
  const def = providerById(String(provider || ""));
  if (!def) return res.status(404).json({ error: "unknown_provider" });
  const creds = (credentials || {}) as Credentials;
  for (const f of def.credentialFields) if (f.required && !creds[f.key]) return res.status(400).json({ error: "missing_credential", detail: `${f.label} is required.` });
  const v = await validateCredentials(def, creds);
  if (!v.ok) return res.status(400).json({ error: "validation_failed", detail: v.detail, provider_status: v.status });
  const { error } = await db().from("integrations").upsert({
    user_id: req.user!.id, provider: def.id, status: "connected",
    credentials: encryptJson(creds), metadata: { validated_at: new Date().toISOString() },
  }, { onConflict: "user_id,provider" });
  if (error) return res.status(500).json({ error: "store_failed", detail: error.message });
  await recordUsage({ userId: req.user!.id, kind: "integration", repoOps: 1 });
  res.json({ ok: true, provider: def.id, detail: v.detail });
});

r.delete("/:provider", async (req: AuthedRequest, res) => {
  if (!dbConfigured) return res.status(503).json({ error: "database_unavailable" });
  const { error } = await db().from("integrations").delete().eq("user_id", req.user!.id).eq("provider", req.params.provider);
  if (error) return res.status(500).json({ error: "disconnect_failed", detail: error.message });
  res.json({ ok: true });
});

// Generic proxy to the provider's official API (real calls, user credentials).
r.post("/:provider/proxy", async (req: AuthedRequest, res) => {
  if (!dbConfigured) return res.status(503).json({ error: "database_unavailable" });
  const def = providerById(req.params.provider);
  if (!def) return res.status(404).json({ error: "unknown_provider" });
  const creds = await getCreds(req.user!.id, def.id);
  if (!creds) return res.status(400).json({ error: "not_connected", detail: `Connect ${def.name} first.` });
  const { method = "GET", path, body } = req.body || {};
  if (!path || !["GET", "POST", "PUT", "PATCH", "DELETE"].includes(String(method).toUpperCase()))
    return res.status(400).json({ error: "invalid_input", detail: "method and path are required." });
  try {
    const out = await providerFetch(def, creds, String(method).toUpperCase(), String(path), body);
    await recordUsage({ userId: req.user!.id, kind: "integration", repoOps: 1, status: out.status < 400 ? "ok" : "error" });
    res.status(out.status).json({ provider: def.id, status: out.status, body: out.body });
  } catch (e) {
    res.status(502).json({ error: "provider_unreachable", detail: e instanceof Error ? e.message : String(e) });
  }
});

// --- GitHub OAuth (optional; PAT flow above always works) ---
r.get("/github/oauth/start", (req: AuthedRequest, res) => {
  const clientId = process.env.GITHUB_CLIENT_ID;
  if (!clientId) return res.status(501).json({ error: "oauth_not_configured", detail: "Set GITHUB_CLIENT_ID/SECRET to enable GitHub OAuth. Personal access tokens work without it." });
  const state = randomBytes(16).toString("hex");
  res.json({ url: `https://github.com/login/oauth/authorize?client_id=${clientId}&scope=repo%20read%3Auser&state=${state}`, state });
});
r.get("/github/oauth/callback", async (req: AuthedRequest, res) => {
  const { code } = req.query as any;
  const clientId = process.env.GITHUB_CLIENT_ID, clientSecret = process.env.GITHUB_CLIENT_SECRET;
  if (!code || !clientId || !clientSecret) return res.status(400).json({ error: "invalid_input" });
  const r2 = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST", headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, code: String(code) }),
  });
  const body = await r2.json() as any;
  if (!body.access_token) return res.status(400).json({ error: "oauth_failed", detail: body.error_description || "GitHub OAuth exchange failed." });
  if (!dbConfigured || !credentialsEncryptionReady()) return res.status(503).json({ error: "server_not_configured" });
  await db().from("integrations").upsert({
    user_id: req.user!.id, provider: "github", status: "connected",
    credentials: encryptJson({ access_token: body.access_token }), metadata: { via: "oauth" },
  }, { onConflict: "user_id,provider" });
  res.json({ ok: true, provider: "github" });
});

// --- Typed GitHub actions ---
r.post("/github/action", async (req: AuthedRequest, res) => {
  if (!dbConfigured) return res.status(503).json({ error: "database_unavailable" });
  const creds = await getCreds(req.user!.id, "github");
  if (!creds) return res.status(400).json({ error: "not_connected", detail: "Connect GitHub first." });
  const { action, ...args } = req.body || {};
  const A: Record<string, () => Promise<any>> = {
    list_repos: () => github.listRepos(creds),
    get_repo: () => github.getRepo(creds, args.owner, args.repo),
    list_contents: () => github.listContents(creds, args.owner, args.repo, args.path || "", args.ref),
    get_file: () => github.getFile(creds, args.owner, args.repo, args.path, args.ref),
    put_file: () => github.putFile(creds, args.owner, args.repo, args.path, args.content, args.message || "Update via Atlas Codex", args.branch, args.sha),
    create_branch: () => github.createBranch(creds, args.owner, args.repo, args.branch, args.from || "main"),
    list_branches: () => github.listBranches(creds, args.owner, args.repo),
    list_commits: () => github.listCommits(creds, args.owner, args.repo, args.branch),
    create_pr: () => github.createPullRequest(creds, args.owner, args.repo, args.title, args.head, args.base, args.body),
    list_prs: () => github.listPullRequests(creds, args.owner, args.repo, args.state || "open"),
    get_pr: () => github.getPullRequest(creds, args.owner, args.repo, Number(args.number)),
    list_pr_files: () => github.listPrFiles(creds, args.owner, args.repo, Number(args.number)),
    create_review: () => github.createReview(creds, args.owner, args.repo, Number(args.number), args.event || "COMMENT", args.body || ""),
    list_issues: () => github.listIssues(creds, args.owner, args.repo, args.state || "open"),
    create_issue: () => github.createIssue(creds, args.owner, args.repo, args.title, args.body, args.labels),
    update_issue: () => github.updateIssue(creds, args.owner, args.repo, Number(args.number), args.patch || {}),
    list_actions: () => github.listActionsRuns(creds, args.owner, args.repo),
    get_workflow_run: () => github.getWorkflowRun(creds, args.owner, args.repo, Number(args.run_id)),
    list_workflow_jobs: () => github.listWorkflowJobs(creds, args.owner, args.repo, Number(args.run_id)),
    rerun_workflow: () => github.rerunWorkflow(creds, args.owner, args.repo, Number(args.run_id)),
    analyze_repo: () => github.analyzeRepo(creds, args.owner, args.repo),
  };
  const fn = A[String(action || "")];
  if (!fn) return res.status(400).json({ error: "unknown_action", detail: `Actions: ${Object.keys(A).join(", ")}` });
  try {
    const out = await fn();
    await recordUsage({ userId: req.user!.id, kind: "integration", repoOps: 1, status: out.status < 400 ? "ok" : "error" });
    res.status(out.status).json({ action, status: out.status, body: out.body });
  } catch (e) {
    res.status(502).json({ error: "github_unreachable", detail: e instanceof Error ? e.message : String(e) });
  }
});

export default r;
