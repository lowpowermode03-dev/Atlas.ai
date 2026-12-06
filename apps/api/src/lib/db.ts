import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const url = process.env.SUPABASE_URL || "";
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";

export const dbConfigured = Boolean(url && serviceKey);

let _client: SupabaseClient | null = null;
export function db(): SupabaseClient {
  if (!dbConfigured) throw new Error("Database not configured: set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY");
  if (!_client) _client = createClient(url, serviceKey, { auth: { persistSession: false } });
  return _client;
}

export async function logError(route: string, message: string, userId?: string) {
  if (!dbConfigured) return;
  try {
    await db().from("error_log").insert({ route, message: message.slice(0, 2000), user_id: userId || null });
  } catch { /* never break the request path on logging */ }
}

export async function recordUsage(e: {
  userId?: string; modelId?: string; kind?: string; tokensIn?: number; tokensOut?: number;
  agentSeconds?: number; repoOps?: number; storageBytes?: number; latencyMs?: number; status?: string; error?: string;
}) {
  if (!dbConfigured) return;
  try {
    await db().from("usage_events").insert({
      user_id: e.userId || null, model_id: e.modelId || null, kind: e.kind || "chat",
      tokens_in: e.tokensIn || 0, tokens_out: e.tokensOut || 0,
      agent_seconds: e.agentSeconds || 0, repo_ops: e.repoOps || 0,
      storage_bytes: e.storageBytes || 0, latency_ms: e.latencyMs || null,
      status: e.status || "ok", error: e.error || null,
    });
  } catch { /* usage logging must not break requests */ }
}

/** True when a Supabase error looks like a network/availability failure rather
 * than a data error. Lets routes answer 503 "database unavailable" honestly. */
export function isDbUnreachable(err: unknown): boolean {
  const m = String((err as { message?: string })?.message ?? err ?? "");
  return /fetch failed|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|network|timeout|socket hang up|Database is possibly not accessible/i.test(m);
}

export function dbErrorBody(err: unknown) {
  const message = String((err as { message?: string })?.message ?? err ?? "database error");
  if (isDbUnreachable(err)) {
    return { status: 503, body: { error: "database_unavailable", detail: `Atlas cannot reach its PostgreSQL database right now (${message}).` } };
  }
  return { status: 500, body: { error: "database_error", detail: message } };
}
