import { db, dbConfigured } from "./db.js";

export interface TierLimits {
  messages_per_day: number; input_tokens_per_day: number; output_tokens_per_day: number;
  agent_minutes_per_day: number; repo_ops_per_day: number; storage_mb: number; concurrent_tasks: number;
}

const FALLBACK: Record<string, TierLimits> = {
  free: { messages_per_day: 50, input_tokens_per_day: 50000, output_tokens_per_day: 20000, agent_minutes_per_day: 10, repo_ops_per_day: 100, storage_mb: 100, concurrent_tasks: 1 },
  plus: { messages_per_day: 500, input_tokens_per_day: 500000, output_tokens_per_day: 200000, agent_minutes_per_day: 120, repo_ops_per_day: 1000, storage_mb: 1024, concurrent_tasks: 3 },
  pro: { messages_per_day: 2500, input_tokens_per_day: 2500000, output_tokens_per_day: 1000000, agent_minutes_per_day: 600, repo_ops_per_day: 5000, storage_mb: 10240, concurrent_tasks: 8 },
  enterprise: { messages_per_day: 100000, input_tokens_per_day: 100000000, output_tokens_per_day: 40000000, agent_minutes_per_day: 10000, repo_ops_per_day: 100000, storage_mb: 102400, concurrent_tasks: 64 },
};

export async function getTierLimits(tier: string): Promise<TierLimits> {
  if (dbConfigured) {
    try {
      const { data } = await db().from("tiers").select("limits").eq("id", tier).single();
      if (data?.limits) return { ...FALLBACK.free, ...data.limits };
    } catch { /* fall through */ }
  }
  return FALLBACK[tier] || FALLBACK.free;
}

async function sumColumn(userId: string, column: string): Promise<number> {
  if (!dbConfigured) return 0;
  const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const { data, error } = await db().from("usage_events")
    .select(column).eq("user_id", userId).gte("created_at", since);
  if (error || !data) return 0;
  return (data as unknown as Record<string, unknown>[])
    .reduce((acc, row) => acc + Number(row[column] || 0), 0);
}

export interface LimitCheck { allowed: boolean; reason?: string; used?: number; limit?: number }

export async function checkLimits(userId: string, tier: string, kind: "message" | "agent" | "repo" | "storage", amount = 1): Promise<LimitCheck> {
  const limits = await getTierLimits(tier);
  if (kind === "message") {
    const { count } = dbConfigured
      ? await db().from("usage_events").select("id", { count: "exact", head: true })
          .eq("user_id", userId).eq("kind", "chat").gte("created_at", new Date(Date.now() - 24 * 3600 * 1000).toISOString())
      : { count: 0 };
    if ((count || 0) >= limits.messages_per_day)
      return { allowed: false, reason: `Daily message limit reached for tier '${tier}' (${limits.messages_per_day}/day). Upgrade in Settings.`, used: count || 0, limit: limits.messages_per_day };
    const tokensIn = await sumColumn(userId, "tokens_in");
    const tokensOut = await sumColumn(userId, "tokens_out");
    if (tokensIn >= limits.input_tokens_per_day)
      return { allowed: false, reason: `Daily input token limit reached for tier '${tier}' (${limits.input_tokens_per_day.toLocaleString()} tokens/day).`, used: tokensIn, limit: limits.input_tokens_per_day };
    if (tokensOut >= limits.output_tokens_per_day)
      return { allowed: false, reason: `Daily output token limit reached for tier '${tier}' (${limits.output_tokens_per_day.toLocaleString()} tokens/day).`, used: tokensOut, limit: limits.output_tokens_per_day };
    return { allowed: true };
  }
  if (kind === "agent") {
    const seconds = await sumColumn(userId, "agent_seconds");
    if (seconds / 60 >= limits.agent_minutes_per_day)
      return { allowed: false, reason: `Daily agent execution limit reached for tier '${tier}' (${limits.agent_minutes_per_day} min/day).`, used: Math.round(seconds / 60), limit: limits.agent_minutes_per_day };
    return { allowed: true };
  }
  if (kind === "repo") {
    const ops = await sumColumn(userId, "repo_ops");
    if (ops + amount > limits.repo_ops_per_day)
      return { allowed: false, reason: `Daily repository operation limit reached for tier '${tier}' (${limits.repo_ops_per_day}/day).`, used: ops, limit: limits.repo_ops_per_day };
    return { allowed: true };
  }
  // storage: current bytes across project files
  if (dbConfigured) {
    const { data } = await db().from("project_files").select("content").eq("user_id", userId);
    const bytes = ((data || []) as unknown as { content: string | null }[])
      .reduce((a, f) => a + Buffer.byteLength(f.content || ""), 0);
    if (bytes + amount > limits.storage_mb * 1024 * 1024)
      return { allowed: false, reason: `Storage limit for tier '${tier}' is ${limits.storage_mb} MB.`, used: bytes, limit: limits.storage_mb * 1024 * 1024 };
  }
  return { allowed: true };
}
