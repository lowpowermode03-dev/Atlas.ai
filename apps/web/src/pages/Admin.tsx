import React, { useEffect, useState } from "react";
import { get, patch, post, put } from "../lib/api";
import { Badge, Empty, ErrorNote, Modal, Section, Spinner, Tabs } from "../components/ui";
import { fmtAgo, fmtDuration, fmtNum, fmtPct, tierLabel } from "../lib/format";

type Tab = "overview" | "users" | "models" | "tiers" | "errors" | "releases";

const LIMIT_LABEL: Record<string, string> = {
  messages_per_day: "Messages / day", input_tokens_per_day: "Input tokens / day", output_tokens_per_day: "Output tokens / day",
  agent_minutes_per_day: "Agent minutes / day", repo_ops_per_day: "Repository ops / day", storage_mb: "Storage (MB)", concurrent_tasks: "Concurrent tasks",
};

function Stat({ label, value, sub, tone }: { label: string; value: React.ReactNode; sub?: string; tone?: "ok" | "warn" | "err" }) {
  return (
    <div className="panel p-3.5">
      <p className="text-2xs uppercase tracking-wide text-ink-500">{label}</p>
      <p className={`mt-1 text-xl font-semibold tabular-nums ${tone === "err" ? "text-err" : tone === "warn" ? "text-warn" : tone === "ok" ? "text-ok" : "text-ink-100"}`}>{value}</p>
      {sub ? <p className="mt-0.5 text-2xs text-ink-500">{sub}</p> : null}
    </div>
  );
}

export default function Admin() {
  const [tab, setTab] = useState<Tab>("overview");
  const [stats, setStats] = useState<any>(null);
  const [users, setUsers] = useState<any[]>([]);
  const [tiers, setTiers] = useState<any[]>([]);
  const [releases, setReleases] = useState<any[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [editTier, setEditTier] = useState<any>(null);
  const [tierJson, setTierJson] = useState("");
  const [newRelease, setNewRelease] = useState({ title: "", notes: "", model_id: "atlas-5.0" });
  const [loadModel, setLoadModel] = useState<{ id: string; path: string; quant: string } | null>(null);

  const load = async () => {
    setLoading(true); setErr(null);
    try {
      const s = await get<any>("/admin/stats");
      setStats(s);
    } catch (e: any) { setErr(e.detail || e.message); }
    finally { setLoading(false); }
  };

  useEffect(() => { void load(); const t = setInterval(load, 30_000); return () => clearInterval(t); }, []);
  useEffect(() => {
    if (tab === "users") { get<{ users: any[] }>("/admin/users").then((r) => setUsers(r.users)).catch((e) => setErr(e.detail || e.message)); }
    if (tab === "tiers") { get<{ tiers: any[] }>("/admin/tiers").then((r) => setTiers(r.tiers)).catch((e) => setErr(e.detail || e.message)); }
    if (tab === "releases") { get<{ releases: any[] }>("/admin/releases").then((r) => setReleases(r.releases)).catch((e) => setErr(e.detail || e.message)); }
  }, [tab]);

  const setUserField = async (id: string, field: "role" | "tier", value: string) => {
    try {
      await patch(`/admin/users/${id}`, { [field]: value });
      setUsers((p) => p.map((u) => (u.id === id ? { ...u, [field]: value } : u)));
    } catch (e: any) { setErr(e.detail || e.message); }
  };

  const toggleModel = async (id: string, enabled: boolean) => {
    try {
      await post(`/models/${id}/enable`, { enabled });
      await load();
    } catch (e: any) { setErr(e.detail || e.message); }
  };

  const doLoadModel = async () => {
    if (!loadModel) return;
    setErr(null);
    try {
      await post(`/models/${loadModel.id}/load`, { checkpoint_path: loadModel.path, quantization: loadModel.quant || undefined });
      setLoadModel(null); await load();
    } catch (e: any) { setErr(e.detail || e.message); }
  };

  const unloadModel = async (id: string) => {
    try { await post(`/models/${id}/unload`); await load(); } catch (e: any) { setErr(e.detail || e.message); }
  };

  const saveTier = async () => {
    if (!editTier) return;
    try {
      const limits = JSON.parse(tierJson);
      await put(`/admin/tiers/${editTier.id}`, { limits });
      setEditTier(null);
      const r = await get<{ tiers: any[] }>("/admin/tiers"); setTiers(r.tiers);
    } catch (e: any) { setErr(e.detail || e.message); }
  };

  const publishRelease = async () => {
    try {
      await post("/admin/releases", newRelease);
      setNewRelease({ title: "", notes: "", model_id: "atlas-5.0" });
      const r = await get<{ releases: any[] }>("/admin/releases"); setReleases(r.releases);
    } catch (e: any) { setErr(e.detail || e.message); }
  };

  if (loading && !stats) return <div className="flex items-center gap-2 p-8 text-sm text-ink-400"><Spinner /> Loading admin data…</div>;

  const u = stats?.usage_7d;
  const inf = stats?.inference;
  const gpu = stats?.gpu;

  return (
    <div className="mx-auto max-w-6xl px-5 py-8 lg:px-8">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Admin control center</h1>
          <p className="mt-1 text-sm text-ink-400">All figures come from real backend data — usage events, profiles, integrations, deployments and inference health.</p>
        </div>
        <button className="btn-outline text-xs" onClick={load}>Refresh</button>
      </div>

      {err ? <div className="mb-3"><ErrorNote onRetry={() => setErr(null)}>{err}</ErrorNote></div> : null}

      <Tabs value={tab} onChange={setTab} tabs={[
        { id: "overview", label: "Overview" }, { id: "users", label: "Users" }, { id: "models", label: "Models" },
        { id: "tiers", label: "Tiers" }, { id: "errors", label: "Errors", count: stats?.errors?.length }, { id: "releases", label: "Releases" },
      ]} />

      <div className="mt-5">
        {tab === "overview" && stats ? (
          <>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Stat label="Total users" value={fmtNum(stats.users.total)} sub="profiles in database" />
              <Stat label="Active (7d)" value={fmtNum(stats.users.active_7d)} sub="users with usage events" />
              <Stat label="Requests (7d)" value={fmtNum(u?.requests)} sub={`${fmtNum(u?.tokens_in)} in / ${fmtNum(u?.tokens_out)} out`} />
              <Stat label="Error rate (7d)" value={fmtPct(u?.error_rate)} sub={`${fmtNum(u?.errors)} errors`} tone={(u?.error_rate || 0) > 0.05 ? "err" : "ok"} />
              <Stat label="Avg latency" value={fmtDuration(u?.avg_latency_ms)} sub="chat + agent requests" />
              <Stat label="Agent seconds" value={fmtNum(u?.agent_seconds)} sub="7-day total execution" />
              <Stat label="Repository ops" value={fmtNum(u?.repo_ops)} sub="integrations + files + tools" />
              <Stat label="Infrastructure cost" value={stats.cost_usd_7d ? `$${(stats.cost_usd_7d.input_usd + stats.cost_usd_7d.output_usd).toFixed(2)}` : "—"}
                sub={stats.cost_usd_7d ? "7-day token cost" : "set COST_PER_1M_* rates"} tone={stats.cost_usd_7d ? "ok" : "warn"} />
            </div>

            <Section title="Inference & GPU">
              <div className="grid gap-3 md:grid-cols-2">
                <div className="panel p-4">
                  <div className="mb-2 flex items-center justify-between">
                    <p className="text-sm font-medium">Inference service</p>
                    <Badge tone={inf?.status === "unreachable" ? "err" : inf?.native_inference_available ? "ok" : "warn"}>
                      {inf?.status === "unreachable" ? "unreachable" : inf?.native_inference_available ? "serving" : "online, idle"}
                    </Badge>
                  </div>
                  <dl className="space-y-1.5 text-xs">
                    <div className="flex justify-between"><dt className="text-ink-400">Loaded models</dt><dd>{inf?.models_loaded?.length ? inf.models_loaded.join(", ") : "none"}</dd></div>
                    <div className="flex justify-between"><dt className="text-ink-400">Queue depth</dt><dd>{fmtNum(inf?.queue_depth)}</dd></div>
                    <div className="flex justify-between"><dt className="text-ink-400">In flight</dt><dd>{fmtNum(inf?.inflight)}</dd></div>
                    <div className="flex justify-between"><dt className="text-ink-400">Requests total</dt><dd>{fmtNum(inf?.requests_total)}</dd></div>
                    <div className="flex justify-between"><dt className="text-ink-400">Errors total</dt><dd>{fmtNum(inf?.errors_total)}</dd></div>
                    <div className="flex justify-between"><dt className="text-ink-400">Uptime</dt><dd>{inf?.uptime_s ? fmtDuration(inf.uptime_s * 1000) : "—"}</dd></div>
                  </dl>
                  {inf?.note ? <p className="mt-2 border-t border-ink-700 pt-2 text-2xs leading-relaxed text-ink-500">{inf.note}</p> : null}
                </div>
                <div className="panel p-4">
                  <p className="mb-2 text-sm font-medium">GPU / VRAM</p>
                  {gpu ? (
                    <div className="space-y-2">
                      {(Array.isArray(gpu) ? gpu : [gpu]).map((g: any, i: number) => (
                        <div key={i} className="rounded border border-ink-700 p-2 text-2xs">
                          <p className="text-ink-200">{g.name || g.device || `GPU ${i}`}</p>
                          <div className="mt-1 grid grid-cols-2 gap-1 text-ink-400">
                            <span>Utilization: {g.utilization_gpu_percent != null ? `${g.utilization_gpu_percent}%` : "—"}</span>
                            <span>VRAM: {g.memory_used_mb != null ? `${fmtNum(g.memory_used_mb)} / ${fmtNum(g.memory_total_mb)} MB` : "—"}</span>
                            <span>Temperature: {g.temperature_c != null ? `${g.temperature_c}°C` : "—"}</span>
                            <span>Power: {g.power_w != null ? `${g.power_w} W` : "—"}</span>
                          </div>
                          {g.memory_total_mb ? (
                            <div className="mt-1.5 h-1 overflow-hidden rounded bg-ink-800">
                              <div className="h-full bg-accent" style={{ width: `${Math.min(100, ((g.memory_used_mb || 0) / g.memory_total_mb) * 100)}%` }} />
                            </div>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  ) : <p className="text-2xs leading-relaxed text-ink-500">No GPU telemetry reported. The inference service exposes GPU/VRAM metrics when it runs on GPU infrastructure with NVML available; this deployment reports none.</p>}
                </div>
              </div>
            </Section>

            <Section title="Requests per model (7d)">
              {u?.by_model && Object.keys(u.by_model).length ? (
                <div className="overflow-hidden rounded border border-ink-700">
                  <table className="w-full">
                    <thead className="bg-ink-850"><tr><th className="th">Model</th><th className="th">Requests</th><th className="th">Tokens in</th><th className="th">Tokens out</th><th className="th">Share</th></tr></thead>
                    <tbody className="divide-y divide-ink-700">
                      {Object.entries(u.by_model).sort((a: any, b: any) => b[1].requests - a[1].requests).map(([id, v]: any) => (
                        <tr key={id}>
                          <td className="td text-xs">{id}</td>
                          <td className="td font-mono text-2xs">{fmtNum(v.requests)}</td>
                          <td className="td font-mono text-2xs">{fmtNum(v.tokens_in)}</td>
                          <td className="td font-mono text-2xs">{fmtNum(v.tokens_out)}</td>
                          <td className="td"><div className="h-1.5 w-24 overflow-hidden rounded bg-ink-800"><div className="h-full bg-accent" style={{ width: `${(v.requests / Math.max(1, u.requests)) * 100}%` }} /></div></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : <Empty title="No usage recorded yet" hint="Usage rows appear as users chat, run Codex sessions, and use integrations." />}
            </Section>

            <div className="grid gap-4 md:grid-cols-2">
              <Section title="Recent deployments">
                <div className="panel divide-y divide-ink-800">
                  {(stats.deployments || []).slice(0, 6).map((d: any, i: number) => (
                    <div key={i} className="flex items-center justify-between px-3 py-2 text-2xs">
                      <span className="text-ink-300">{d.provider} · {d.project_ref || "—"}</span>
                      <span className={d.status === "ERROR" ? "text-err" : "text-ink-400"}>{d.status}</span>
                    </div>
                  ))}
                  {!stats.deployments?.length ? <p className="px-3 py-3 text-2xs text-ink-500">No deployments recorded.</p> : null}
                </div>
              </Section>
              <Section title="Integrations in use">
                <div className="panel divide-y divide-ink-800">
                  {Object.entries((stats.integrations || []).reduce((acc: any, i: any) => ({ ...acc, [i.provider]: (acc[i.provider] || 0) + 1 }), {})).map(([p, n]: any) => (
                    <div key={p} className="flex items-center justify-between px-3 py-2 text-2xs"><span className="text-ink-300">{p}</span><span className="text-ink-400">{n} connections</span></div>
                  ))}
                  {!stats.integrations?.length ? <p className="px-3 py-3 text-2xs text-ink-500">No integrations connected.</p> : null}
                </div>
              </Section>
            </div>
          </>
        ) : null}

        {tab === "users" ? (
          <div className="overflow-hidden rounded border border-ink-700">
            <table className="w-full">
              <thead className="bg-ink-850"><tr><th className="th">Email</th><th className="th">Name</th><th className="th">Tier</th><th className="th">Role</th><th className="th">Verified</th><th className="th">Joined</th></tr></thead>
              <tbody className="divide-y divide-ink-700">
                {users.map((usr) => (
                  <tr key={usr.id} className="hover:bg-ink-900">
                    <td className="td text-xs">{usr.email}</td>
                    <td className="td text-xs">{usr.display_name || "—"}</td>
                    <td className="td">
                      <select className="field py-0.5 text-2xs" value={usr.tier} onChange={(e) => setUserField(usr.id, "tier", e.target.value)}>
                        {["free", "plus", "pro", "enterprise"].map((t) => <option key={t} value={t}>{tierLabel[t]}</option>)}
                      </select>
                    </td>
                    <td className="td">
                      <select className="field py-0.5 text-2xs" value={usr.role} onChange={(e) => setUserField(usr.id, "role", e.target.value)}>
                        <option value="user">user</option><option value="admin">admin</option>
                      </select>
                    </td>
                    <td className="td">{usr.email_verified ? <Badge tone="ok">yes</Badge> : <Badge tone="warn">no</Badge>}</td>
                    <td className="td text-2xs text-ink-400">{fmtAgo(usr.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {users.length === 0 ? <Empty title="No users" /> : null}
          </div>
        ) : null}

        {tab === "models" && stats ? (
          <div className="overflow-hidden rounded border border-ink-700">
            <table className="w-full">
              <thead className="bg-ink-850">
                <tr><th className="th">Model</th><th className="th">Params</th><th className="th">Weights</th><th className="th">Enabled</th><th className="th">Serving</th><th className="th">Actions</th></tr>
              </thead>
              <tbody className="divide-y divide-ink-700">
                {stats.models.map((m: any) => (
                  <tr key={m.id}>
                    <td className="td text-xs">{m.display_name}</td>
                    <td className="td font-mono text-2xs">{fmtNum(m.total_params_computed)}</td>
                    <td className="td">{m.weights_present ? <Badge tone="ok">present</Badge> : <Badge tone="neutral">none</Badge>}</td>
                    <td className="td">
                      <button className={`rounded px-1.5 py-0.5 text-2xs ${m.enabled ? "bg-ok/10 text-ok" : "bg-err/10 text-err"}`} onClick={() => toggleModel(m.id, !m.enabled)}>
                        {m.enabled ? "enabled" : "disabled"}
                      </button>
                    </td>
                    <td className="td">{m.serving_now ? <Badge tone="ok">serving</Badge> : <span className="text-2xs text-ink-500">idle</span>}</td>
                    <td className="td">
                      <div className="flex gap-2 text-2xs">
                        <button className="text-accent hover:underline" onClick={() => setLoadModel({ id: m.id, path: "", quant: "" })}>Load</button>
                        <button className="text-ink-400 hover:text-ink-100" onClick={() => unloadModel(m.id)}>Unload</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}

        {tab === "tiers" ? (
          <div className="overflow-hidden rounded border border-ink-700">
            <table className="w-full">
              <thead className="bg-ink-850"><tr><th className="th">Tier</th>{Object.keys(LIMIT_LABEL).map((k) => <th key={k} className="th hidden lg:table-cell">{LIMIT_LABEL[k]}</th>)}<th className="th">Edit</th></tr></thead>
              <tbody className="divide-y divide-ink-700">
                {tiers.map((t) => (
                  <tr key={t.id}>
                    <td className="td text-xs">{tierLabel[t.id] || t.id}</td>
                    {Object.keys(LIMIT_LABEL).map((k) => <td key={k} className="td hidden font-mono text-2xs lg:table-cell">{fmtNum(t.limits?.[k])}</td>)}
                    <td className="td"><button className="text-2xs text-accent hover:underline" onClick={() => { setEditTier(t); setTierJson(JSON.stringify(t.limits, null, 2)); }}>Edit</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}

        {tab === "errors" ? (
          <div className="overflow-hidden rounded border border-ink-700">
            <table className="w-full">
              <thead className="bg-ink-850"><tr><th className="th">When</th><th className="th">Route</th><th className="th">Message</th></tr></thead>
              <tbody className="divide-y divide-ink-700">
                {(stats?.errors || []).map((e: any) => (
                  <tr key={e.id}><td className="td whitespace-nowrap text-2xs text-ink-400">{fmtAgo(e.created_at)}</td>
                    <td className="td font-mono text-2xs">{e.route}</td>
                    <td className="td text-2xs text-err/90">{String(e.message).slice(0, 220)}</td></tr>
                ))}
              </tbody>
            </table>
            {(stats?.errors || []).length === 0 ? <Empty title="No errors logged" hint="Errors from API routes and the agent are recorded here." /> : null}
          </div>
        ) : null}

        {tab === "releases" ? (
          <div className="grid gap-4 md:grid-cols-2">
            <div className="panel p-4">
              <p className="mb-2 text-sm font-medium">Publish model release update</p>
              <div className="space-y-2">
                <input className="field text-xs" placeholder="Title (e.g. Atlas 5.0 — training run 1)" value={newRelease.title} onChange={(e) => setNewRelease({ ...newRelease, title: e.target.value })} />
                <select className="field text-xs" value={newRelease.model_id} onChange={(e) => setNewRelease({ ...newRelease, model_id: e.target.value })}>
                  {["atlas-1.0", "atlas-2.0", "atlas-3.0", "atlas-4.0", "atlas-5.0", "atlas-codex"].map((m) => <option key={m} value={m}>{m}</option>)}
                </select>
                <textarea className="field h-24 text-xs" placeholder="Notes: checkpoints, eval results, infrastructure"
                  value={newRelease.notes} onChange={(e) => setNewRelease({ ...newRelease, notes: e.target.value })} />
                <button className="btn-primary text-xs" onClick={publishRelease} disabled={!newRelease.title}>Publish release</button>
              </div>
            </div>
            <div className="panel divide-y divide-ink-800 p-1">
              {releases.length === 0 ? <p className="p-3 text-2xs text-ink-500">No releases published.</p> : releases.map((r) => (
                <div key={r.id} className="p-2.5">
                  <div className="flex items-center justify-between gap-2"><span className="text-xs text-ink-100">{r.title}</span><span className="text-2xs text-ink-500">{fmtAgo(r.published_at)}</span></div>
                  {r.model_id ? <p className="text-2xs text-ink-400">{r.model_id}</p> : null}
                  {r.notes ? <p className="mt-1 whitespace-pre-wrap text-2xs text-ink-400">{r.notes}</p> : null}
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </div>

      <Modal open={Boolean(editTier)} onClose={() => setEditTier(null)} title={`Edit limits — ${editTier?.id}`}>
        <div className="space-y-3">
          <p className="text-2xs text-ink-400">Limits are enforced by the gateway on every request. Invalid JSON is rejected.</p>
          <textarea className="field h-64 font-mono text-xs" value={tierJson} onChange={(e) => setTierJson(e.target.value)} />
          <div className="flex justify-end gap-2"><button className="btn-ghost" onClick={() => setEditTier(null)}>Cancel</button><button className="btn-primary" onClick={saveTier}>Save limits</button></div>
        </div>
      </Modal>

      <Modal open={Boolean(loadModel)} onClose={() => setLoadModel(null)} title={`Load checkpoint — ${loadModel?.id}`}>
        <div className="space-y-3">
          <p className="text-2xs leading-relaxed text-ink-400">
            Loads a real checkpoint into the Atlas inference service over its authenticated internal API. The path must exist on
            the GPU host. Loading fails honestly if the checkpoint is missing or the service is unreachable.
          </p>
          <div><label className="label">Checkpoint path on the GPU host</label>
            <input className="field font-mono text-xs" value={loadModel?.path || ""} onChange={(e) => setLoadModel((p) => (p ? { ...p, path: e.target.value } : p))} placeholder="/models/atlas-5.0"
              /></div>
          <div><label className="label">Quantization (optional)</label>
            <select className="field text-xs" value={loadModel?.quant || ""} onChange={(e) => setLoadModel((p) => (p ? { ...p, quant: e.target.value } : p))}>
              <option value="">none (bf16)</option><option value="fp8">fp8</option><option value="int8">int8</option>
            </select></div>
          <div className="flex justify-end gap-2"><button className="btn-ghost" onClick={() => setLoadModel(null)}>Cancel</button>
            <button className="btn-primary" onClick={doLoadModel} disabled={!loadModel?.path}>Load model</button></div>
        </div>
      </Modal>
    </div>
  );
}
