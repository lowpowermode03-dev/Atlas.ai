import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { del, get, patch, post } from "../lib/api";
import { useAuth } from "../lib/useAuth";
import { Badge, ErrorNote, Modal, Section, Spinner } from "../components/ui";
import { tierLabel, fmtNum } from "../lib/format";

interface Tier { id: string; limits: Record<string, number>; created_at?: string }
interface UsageDay { model_id: string | null; kind: string; tokens_in: number; tokens_out: number; created_at: string }

const LIMIT_LABEL: Record<string, string> = {
  messages_per_day: "Messages / day",
  input_tokens_per_day: "Input tokens / day",
  output_tokens_per_day: "Output tokens / day",
  agent_minutes_per_day: "Agent minutes / day",
  repo_ops_per_day: "Repository ops / day",
  storage_mb: "Storage (MB)",
  concurrent_tasks: "Concurrent tasks",
};

export default function Settings() {
  const { user, setUser, logout, refresh } = useAuth();
  const nav = useNavigate();
  const [name, setName] = useState("");
  const [instructions, setInstructions] = useState("");
  const [tiers, setTiers] = useState<Tier[]>([]);
  const [usage, setUsage] = useState<UsageDay[]>([]);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [showDelete, setShowDelete] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const [showVerify, setShowVerify] = useState(false);
  const [verifyToken, setVerifyToken] = useState("");

  useEffect(() => {
    if (!user) return;
    setName(user.display_name || "");
    setInstructions(user.custom_instructions || "");
    get<{ tiers: Tier[] }>("/tiers").then((r) => setTiers(r.tiers)).catch(() => {});
  }, [user]);

  const myTier = tiers.find((t) => t.id === user?.tier);

  const save = async () => {
    setSaving(true); setMsg(null); setErr(null);
    try {
      const r = await patch<{ user: any }>("/auth/me", { display_name: name, custom_instructions: instructions });
      setUser({ ...(user as any), ...r.user });
      setMsg("Profile saved.");
    } catch (e: any) { setErr(e.detail || e.message); }
    finally { setSaving(false); }
  };

  const verifyEmail = async () => {
    setErr(null);
    try { await post("/auth/verify-email", { token: verifyToken }); setMsg("Email verified."); setShowVerify(false); await refresh(); }
    catch (e: any) { setErr(e.detail || e.message); }
  };

  const deleteAccount = async () => {
    setErr(null);
    try {
      await del("/auth/me");
      logout(); nav("/");
    } catch (e: any) { setErr(e.detail || e.message); }
  };

  return (
    <div className="mx-auto max-w-3xl px-5 py-8">
      <h1 className="mb-1 text-xl font-semibold tracking-tight">Settings</h1>
      <p className="mb-6 text-sm text-ink-400">Account, plan, and usage.</p>

      {err ? <div className="mb-3"><ErrorNote>{err}</ErrorNote></div> : null}
      {msg ? <div className="mb-3 rounded border border-ok/30 bg-ok/10 px-3 py-2 text-xs text-ok">{msg}</div> : null}

      <Section title="Profile">
        <div className="panel space-y-3 p-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-sm text-ink-100">{user?.email}</p>
              <p className="text-2xs text-ink-400">Account ID {user?.id?.slice(0, 12)}…</p>
            </div>
            <div className="flex items-center gap-2">
              <Badge tone={user?.email_verified ? "ok" : "warn"}>{user?.email_verified ? "email verified" : "email unverified"}</Badge>
              {!user?.email_verified ? <button className="btn-outline text-xs" onClick={() => setShowVerify(true)}>Verify</button> : null}
            </div>
          </div>
          <div><label className="label">Display name</label><input className="field" value={name} onChange={(e) => setName(e.target.value)} /></div>
          <div>
            <label className="label">Custom instructions</label>
            <textarea className="field h-28 resize-y text-xs" value={instructions} onChange={(e) => setInstructions(e.target.value)}
              placeholder="Applied to every conversation on your account." />
          </div>
          <div className="flex justify-end"><button className="btn-primary" onClick={save} disabled={saving}>{saving ? "Saving…" : "Save changes"}</button></div>
        </div>
      </Section>

      <Section title="Plan & limits" description="Limits are configured by Atlas administrators per tier. These are the values currently in effect for your account.">
        <div className="panel p-4">
          <div className="mb-3 flex items-center gap-2">
            <span className="text-sm font-medium">{tierLabel[user?.tier || "free"]}</span>
            <Badge tone={user?.tier === "free" ? "neutral" : "accent"}>current tier</Badge>
          </div>
          {myTier ? (
            <div className="grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
              {Object.entries(myTier.limits).map(([k, v]) => (
                <div key={k} className="flex items-baseline justify-between gap-2 border-b border-ink-800 pb-1 text-xs">
                  <span className="text-ink-400">{LIMIT_LABEL[k] || k}</span>
                  <span className="font-mono text-ink-200">{fmtNum(v)}</span>
                </div>
              ))}
            </div>
          ) : <p className="text-xs text-ink-500">Tier limits are available when the database is reachable.</p>}
          {tiers.length > 0 ? (
            <div className="mt-4 overflow-hidden rounded border border-ink-700">
              <table className="w-full">
                <thead className="bg-ink-850"><tr><th className="th">Tier</th><th className="th">Messages/day</th><th className="th">Agent min/day</th><th className="th">Storage</th></tr></thead>
                <tbody className="divide-y divide-ink-700">
                  {tiers.map((t) => (
                    <tr key={t.id} className={t.id === user?.tier ? "bg-accent/5" : ""}>
                      <td className="td text-xs">{tierLabel[t.id] || t.id}</td>
                      <td className="td font-mono text-2xs">{fmtNum(t.limits.messages_per_day)}</td>
                      <td className="td font-mono text-2xs">{fmtNum(t.limits.agent_minutes_per_day)}</td>
                      <td className="td font-mono text-2xs">{fmtNum(t.limits.storage_mb)} MB</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          <p className="mt-3 text-2xs leading-relaxed text-ink-500">
            Atlas does not offer unlimited usage. Every request is metered against your tier so the shared GPU infrastructure
            stays available for everyone. Subscription changes are made by Atlas administrators.
          </p>
        </div>
      </Section>

      <Section title="Danger zone">
        <div className="panel border-err/30 p-4">
          <p className="text-xs leading-relaxed text-ink-400">
            Deleting your account removes your profile, conversations, messages, projects, files, agent sessions, integrations
            and deployment records from Atlas.
          </p>
          <button className="btn-danger mt-3" onClick={() => setShowDelete(true)}>Delete account</button>
        </div>
      </Section>

      <Modal open={showVerify} onClose={() => setShowVerify(false)} title="Verify email">
        <div className="space-y-3">
          <p className="text-xs leading-relaxed text-ink-400">
            Paste the verification token issued at registration. In production this token is delivered by email once SMTP is configured.
          </p>
          <input className="field font-mono text-xs" value={verifyToken} onChange={(e) => setVerifyToken(e.target.value)} placeholder="verification token" />
          <div className="flex justify-end gap-2"><button className="btn-ghost" onClick={() => setShowVerify(false)}>Cancel</button><button className="btn-primary" onClick={verifyEmail} disabled={!verifyToken}>Verify</button></div>
        </div>
      </Modal>

      <Modal open={showDelete} onClose={() => setShowDelete(false)} title="Delete account">
        <div className="space-y-3">
          <p className="text-sm text-ink-200">This permanently deletes your Atlas account and all associated data.</p>
          <p className="text-xs text-ink-400">Type <span className="font-mono text-err">delete my account</span> to confirm.</p>
          <input className="field text-xs" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} />
          <div className="flex justify-end gap-2">
            <button className="btn-ghost" onClick={() => setShowDelete(false)}>Cancel</button>
            <button className="btn-danger" onClick={deleteAccount} disabled={confirmText !== "delete my account"}>Delete permanently</button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
