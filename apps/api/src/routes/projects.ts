import { Router } from "express";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtempSync, writeFileSync, existsSync, readFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep, dirname } from "node:path";
import { db, dbConfigured, recordUsage } from "../lib/db.js";
import { requireAuth, type AuthedRequest } from "../lib/auth.js";
import { checkLimits } from "../lib/limits.js";
import { indexProject, searchIndex, dependencyGraph } from "../agent/indexer.js";

const run = promisify(execFile);
const r = Router();
r.use(requireAuth);

function needDb(res: any) { if (!dbConfigured) { res.status(503).json({ error: "database_unavailable" }); return true; } return false; }

async function ownedProject(userId: string, projectId: string) {
  const { data } = await db().from("projects").select("*").eq("id", projectId).eq("user_id", userId).single();
  return data;
}
async function projectFiles(projectId: string) {
  const { data } = await db().from("project_files").select("*").eq("project_id", projectId).order("path");
  return data || [];
}

r.get("/", async (req: AuthedRequest, res) => {
  if (needDb(res)) return;
  const { data } = await db().from("projects").select("*").eq("user_id", req.user!.id).order("created_at", { ascending: false });
  res.json({ projects: data || [] });
});
r.post("/", async (req: AuthedRequest, res) => {
  if (needDb(res)) return;
  const { name, description } = req.body || {};
  if (!name) return res.status(400).json({ error: "invalid_input", detail: "name is required." });
  const { data, error } = await db().from("projects").insert({ user_id: req.user!.id, name: String(name), description: description || "" }).select().single();
  if (error) return res.status(500).json({ error: "create_failed", detail: error.message });
  res.status(201).json({ project: data });
});
r.get("/:id", async (req: AuthedRequest, res) => {
  if (needDb(res)) return;
  const p = await ownedProject(req.user!.id, req.params.id);
  if (!p) return res.status(404).json({ error: "not_found" });
  res.json({ project: p });
});
r.delete("/:id", async (req: AuthedRequest, res) => {
  if (needDb(res)) return;
  const { error } = await db().from("projects").delete().eq("id", req.params.id).eq("user_id", req.user!.id);
  if (error) return res.status(500).json({ error: "delete_failed", detail: error.message });
  res.json({ ok: true });
});

// --- Files ---
r.get("/:id/files", async (req: AuthedRequest, res) => {
  if (needDb(res)) return;
  if (!(await ownedProject(req.user!.id, req.params.id))) return res.status(404).json({ error: "not_found" });
  const files = await projectFiles(req.params.id);
  res.json({ files: files.map((f: any) => ({ id: f.id, path: f.path, updated_at: f.updated_at, size: Buffer.byteLength(f.content || "") })) });
});
r.get("/:id/files/*", async (req: AuthedRequest, res) => {
  if (needDb(res)) return;
  const path = (req.params as any)[0];
  const { data } = await db().from("project_files").select("*").eq("project_id", req.params.id).eq("user_id", req.user!.id).eq("path", path).single();
  if (!data) return res.status(404).json({ error: "not_found" });
  res.json({ file: data });
});
r.put("/:id/files/*", async (req: AuthedRequest, res) => {
  if (needDb(res)) return;
  const path = (req.params as any)[0];
  const { content } = req.body || {};
  if (typeof content !== "string") return res.status(400).json({ error: "invalid_input", detail: "content (string) is required." });
  const limit = await checkLimits(req.user!.id, req.user!.tier, "storage", Buffer.byteLength(content));
  if (!limit.allowed) return res.status(429).json({ error: "usage_limit", detail: limit.reason });
  const { data, error } = await db().from("project_files")
    .upsert({ project_id: req.params.id, user_id: req.user!.id, path, content, updated_at: new Date().toISOString() }, { onConflict: "project_id,path" })
    .select().single();
  if (error) return res.status(500).json({ error: "save_failed", detail: error.message });
  await recordUsage({ userId: req.user!.id, kind: "repo", repoOps: 1 });
  res.json({ file: data });
});
r.delete("/:id/files/*", async (req: AuthedRequest, res) => {
  if (needDb(res)) return;
  const path = (req.params as any)[0];
  const { error } = await db().from("project_files").delete().eq("project_id", req.params.id).eq("user_id", req.user!.id).eq("path", path);
  if (error) return res.status(500).json({ error: "delete_failed", detail: error.message });
  res.json({ ok: true });
});

// --- Search / index / dependency analysis ---
r.get("/:id/search", async (req: AuthedRequest, res) => {
  if (needDb(res)) return;
  if (!(await ownedProject(req.user!.id, req.params.id))) return res.status(404).json({ error: "not_found" });
  const q = String(req.query.q || "");
  if (!q) return res.status(400).json({ error: "invalid_input", detail: "q is required." });
  const files = await projectFiles(req.params.id);
  const index = indexProject(files.map((f: any) => ({ path: f.path, content: f.content })));
  res.json({ results: searchIndex(index, q, 20) });
});
r.get("/:id/dependencies", async (req: AuthedRequest, res) => {
  if (needDb(res)) return;
  if (!(await ownedProject(req.user!.id, req.params.id))) return res.status(404).json({ error: "not_found" });
  const files = await projectFiles(req.params.id);
  res.json({ graph: dependencyGraph(files.map((f: any) => ({ path: f.path, content: f.content }))) });
});

// --- Terminal / test runner (sandboxed: temp dir materialized from project files) ---
const ALLOWED_COMMANDS = new Set(["node", "npm", "npx", "python3", "pip", "git", "ls", "cat", "echo", "pwd", "tsc", "go", "cargo", "rustc", "java", "javac", "dotnet", "ruby", "php", "make", "cmake", "docker"]);
async function materialize(projectId: string): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), "atlas-proj-"));
  const files = await projectFiles(projectId);
  for (const f of files) {
    const dest = join(dir, f.path);
    // Resolve and confine to the temp dir; skip anything that escapes it.
    if (!resolve(dest).startsWith(resolve(dir) + sep)) continue;
    try {
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, f.content);
    } catch { /* skip unsafe or unwritable paths */ }
  }
  return dir;
}

r.post("/:id/terminal", async (req: AuthedRequest, res) => {
  if (needDb(res)) return;
  if (!(await ownedProject(req.user!.id, req.params.id))) return res.status(404).json({ error: "not_found" });
  const { command, args = [], timeout_ms = 30000 } = req.body || {};
  if (!command || !ALLOWED_COMMANDS.has(String(command)))
    return res.status(400).json({ error: "command_not_allowed", detail: `Allowed commands: ${[...ALLOWED_COMMANDS].join(", ")}` });
  const limit = await checkLimits(req.user!.id, req.user!.tier, "repo", 1);
  if (!limit.allowed) return res.status(429).json({ error: "usage_limit", detail: limit.reason });
  const dir = await materialize(req.params.id);
  try {
    const { stdout, stderr } = await run(String(command), (args as string[]).map(String), { cwd: dir, timeout: Math.min(Number(timeout_ms) || 30000, 120000), maxBuffer: 2 * 1024 * 1024 });
    await recordUsage({ userId: req.user!.id, kind: "terminal", repoOps: 1 });
    res.json({ stdout: stdout.slice(-20000), stderr: stderr.slice(-20000), exit_code: 0, cwd_note: "Commands run in an ephemeral sandbox materialized from project files; changes are not persisted back. Use file save or the agent for persistent edits." });
  } catch (e: any) {
    res.json({ stdout: (e.stdout || "").slice(-20000), stderr: (e.stderr || e.message || "").slice(-20000), exit_code: e.code ?? 1 });
  }
});

r.post("/:id/test", async (req: AuthedRequest, res) => {
  if (needDb(res)) return;
  if (!(await ownedProject(req.user!.id, req.params.id))) return res.status(404).json({ error: "not_found" });
  const { runner = "npm test" } = req.body || {};
  const dir = await materialize(req.params.id);
  const [cmd, ...rest] = String(runner).split(/\s+/);
  try {
    const { stdout, stderr } = await run(cmd, rest, { cwd: dir, timeout: 120000, maxBuffer: 4 * 1024 * 1024 });
    res.json({ stdout: stdout.slice(-30000), stderr: stderr.slice(-30000), exit_code: 0 });
  } catch (e: any) {
    res.json({ stdout: (e.stdout || "").slice(-30000), stderr: (e.stderr || e.message || "").slice(-30000), exit_code: e.code ?? 1 });
  }
});

export default r;
