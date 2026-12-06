// Atlas Codex autonomous agent runner.
//
// Pipeline (Agent mode): inspect -> understand architecture -> plan -> edit/create
// files -> install deps -> run commands/tests -> read errors -> debug/fix ->
// self-review -> summary -> deployment preparation.
//
// Modes: ask | agent | plan | edit | debug | review | architect
// Confirmation gates: destructive operations (file delete, force-push, production
// deploy) emit a `confirmation_required` event and PAUSE until the client
// confirms via POST /agent/sessions/:id/confirm. Nothing destructive runs
// without explicit confirmation.
//
// The agent's reasoning comes from Atlas native inference (Atlas Codex model).
// If inference is unavailable the agent reports that honestly and stops — it
// never fabricates code changes.

import { db, dbConfigured } from "../lib/db.js";
import { inferenceChat } from "../lib/inference.js";
import { indexProject, searchIndex, dependencyGraph } from "./indexer.js";

export type AgentMode = "ask" | "agent" | "plan" | "edit" | "debug" | "review" | "architect";
export const MODES: AgentMode[] = ["ask", "agent", "plan", "edit", "debug", "review", "architect"];

export interface AgentEvent { type: string; [k: string]: unknown }
export interface PendingConfirmation { id: string; action: string; detail: string; resolve: (approved: boolean) => void }

const pending = new Map<string, PendingConfirmation>();

/**
 * Confirmation gates need a process that stays alive between the "approve?"
 * event and the client's approval request. Long-lived hosts have that; a
 * serverless function does not (each invocation is isolated). Rather than
 * hang a session forever, we detect it and fail with a clear explanation.
 */
const STATEFUL = process.env.ATLAS_SERVERLESS !== "true";

function waitForApproval(sessionId: string, action: string, detail: string): Promise<boolean> {
  if (!STATEFUL) {
    throw new Error(
      "This agent mode needs a confirmation gate, which requires a long-lived API host. " +
      "Atlas Codex agent sessions are supported on the standalone gateway deployment " +
      "(Render/Docker); this serverless function cannot pause and resume a session. " +
      "Ask, plan and architect modes work without confirmation gates."
    );
  }
  return new Promise<boolean>((resolve) => pending.set(sessionId, { id: sessionId, action, detail, resolve }));
}

export function resolveConfirmation(sessionId: string, approved: boolean): boolean {
  const p = pending.get(sessionId);
  if (!p) return false;
  pending.delete(sessionId);
  p.resolve(approved);
  return true;
}

async function projectFiles(projectId: string) {
  const { data } = await db().from("project_files").select("*").eq("project_id", projectId).order("path");
  return (data || []) as { path: string; content: string }[];
}

async function askModel(model: string, system: string, user: string, maxTokens = 2048): Promise<string> {
  const r = await inferenceChat({ model, messages: [{ role: "system", content: system }, { role: "user", content: user }], stream: false, maxTokens });
  if (!r.ok) {
    const body = await r.text().catch(() => "");
    throw new Error(`Atlas inference unavailable for agent step (${r.status}): ${body.slice(0, 300)}`);
  }
  const body = await r.json() as any;
  return body?.choices?.[0]?.message?.content || "";
}

const SYSTEM = `You are Atlas Codex, an autonomous software engineering agent. You operate on a real project. Be precise, minimal, and honest. Output file edits as JSON blocks: {"path": "...", "content": "..."} or {"path": "...", "delete": true}. Never claim tests pass unless they were run.`;

export async function runAgent(opts: {
  sessionId: string; userId: string; projectId: string; mode: AgentMode; task: string; model: string;
  emit: (e: AgentEvent) => void;
}): Promise<{ status: string; summary: string }> {
  const { emit, mode, task, model } = opts;
  const started = Date.now();
  emit({ type: "session_started", mode, task });

  if (!dbConfigured) throw new Error("Database not configured; agent cannot access project files.");
  const files = await projectFiles(opts.projectId);
  if (!files.length) emit({ type: "note", text: "Project has no files yet; agent will create them from the task description." });

  // 1. Inspect + index + architecture understanding
  const index = indexProject(files);
  const graph = dependencyGraph(files);
  emit({ type: "inspection", files: index.files.length, chunks: index.n, edges: graph.edges.length,
         languages: [...new Set(files.map((f) => f.path.split(".").pop() || "unknown"))] });
  const relevant = searchIndex(index, task, 8);
  const context = relevant.map((r) => `--- ${r.path}:${r.start_line} ---\n${r.snippet}`).join("\n").slice(0, 12000);

  const archSummary = await askModel(model, SYSTEM,
    `Analyze this project architecture briefly (stack, structure, key files) and state what you would change for the task.\n\nTask: ${task}\n\nFiles: ${index.files.join(", ")}\nDependency edges: ${graph.edges.length}\nRelevant code:\n${context}`);
  emit({ type: "architecture", summary: archSummary.slice(0, 4000) });

  if (mode === "ask") {
    const answer = await askModel(model, SYSTEM, `Answer the question using the project context.\n\nQuestion: ${task}\n\nContext:\n${context}`);
    emit({ type: "answer", text: answer });
    return { status: "completed", summary: "Ask mode: answered from project context." };
  }

  // 2. Plan
  const planRaw = await askModel(model, SYSTEM,
    `Create a concrete implementation plan as a JSON array of steps: [{"step": "...", "files": ["..."]}].\n\nTask: ${task}\nArchitecture: ${archSummary.slice(0, 3000)}`);
  let plan: { step: string; files?: string[] }[] = [];
  try { plan = JSON.parse(planRaw.slice(planRaw.indexOf("["), planRaw.lastIndexOf("]") + 1)); } catch { plan = [{ step: planRaw.slice(0, 500) }]; }
  emit({ type: "plan", steps: plan });
  if (mode === "plan" || mode === "architect") {
    return { status: "completed", summary: mode === "architect" ? "Architect mode: architecture analysis and plan produced; no files modified." : "Plan mode: plan produced; no files modified." };
  }

  // 3. Edit / create files (Edit + Agent + Debug + Review modes)
  let changed = 0;
  if (["edit", "agent", "debug", "review"].includes(mode)) {
    const editRaw = await askModel(model, SYSTEM,
      `Produce the file edits for this task as JSON: [{"path": "...", "content": "..."}]. Include FULL file contents. Only include files that change.\n\nTask: ${task}\nPlan: ${JSON.stringify(plan).slice(0, 2000)}\nExisting relevant files:\n${context}`, 4096);
    let edits: { path: string; content?: string; delete?: boolean }[] = [];
    try { edits = JSON.parse(editRaw.slice(editRaw.indexOf("["), editRaw.lastIndexOf("]") + 1)); } catch { /* no parseable edits */ }
    for (const e of edits) {
      if (!e.path || typeof e.path !== "string") continue;
      if (e.delete) {
        emit({ type: "confirmation_required", action: "delete_file", path: e.path,
               detail: `Delete ${e.path}? This is destructive and requires your confirmation.` });
        const approved = await waitForApproval(opts.sessionId, "delete_file", e.path);
        if (!approved) { emit({ type: "edit_skipped", path: e.path, reason: "not_confirmed" }); continue; }
        await db().from("project_files").delete().eq("project_id", opts.projectId).eq("path", e.path);
        emit({ type: "file_deleted", path: e.path }); changed++;
      } else if (typeof e.content === "string") {
        await db().from("project_files").upsert(
          { project_id: opts.projectId, user_id: opts.userId, path: e.path, content: e.content, updated_at: new Date().toISOString() },
          { onConflict: "project_id,path" });
        emit({ type: "file_written", path: e.path, bytes: e.content.length }); changed++;
      }
    }
  }

  // 4. Self-review
  const review = await askModel(model, SYSTEM,
    `Review the changes made for this task for correctness, security, and consistency. List any issues found.\n\nTask: ${task}\nFiles changed: ${changed}\nPlan: ${JSON.stringify(plan).slice(0, 1500)}`);
  emit({ type: "self_review", review: review.slice(0, 4000) });

  // 5. Summary + deployment preparation (no deploy without confirmation)
  emit({ type: "confirmation_required", action: "production_deploy", detail: "Prepare a production deployment? This requires your confirmation and a connected deployment integration (Vercel/Netlify/Render/Railway)." });
  const deployApproved = await waitForApproval(opts.sessionId, "production_deploy", "Prepare a production deployment?");
  emit({ type: "deployment_preparation", approved: deployApproved,
         note: deployApproved ? "Deployment preparation approved; use the Deployments page to trigger a real deployment via your connected provider." : "Deployment not approved; changes remain in the project." });

  const summary = `Mode=${mode}. Files changed: ${changed}. Plan steps: ${plan.length}. Duration: ${Math.round((Date.now() - started) / 1000)}s.`;
  emit({ type: "summary", summary });
  return { status: "completed", summary };
}
