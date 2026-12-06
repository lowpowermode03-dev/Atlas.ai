import React, { useState } from "react";
import { Link } from "react-router-dom";
import { post } from "../lib/api";
import { useApi } from "../lib/useApi";
import { Badge, Empty, ErrorNote, Modal, Spinner } from "../components/ui";
import { fmtAgo } from "../lib/format";

interface Row { id: string; provider: string; project_ref: string; external_id: string | null; status: string; url: string | null; created_at: string }

export default function Deployments() {
  const { data, error, loading, reload } = useApi<{ deployments: Row[]; vercel_live: any }>("/deployments");
  const [show, setShow] = useState(false);
  const [repo, setRepo] = useState("");
  const [ref, setRef] = useState("main");
  const [busy, setBusy] = useState(false);
  const [modalErr, setModalErr] = useState<string | null>(null);
  const [logs, setLogs] = useState<{ id: string; text: string } | null>(null);

  const isConnected = Boolean(data?.vercel_live);

  const deploy = async () => {
    setBusy(true); setModalErr(null);
    try {
      await post("/deployments", { repo, ref, target: "production", confirmed: true });
      setShow(false); setRepo(""); await reload();
    } catch (e: any) { setModalErr(e.detail || e.message); }
    finally { setBusy(false); }
  };

  const showLogs = async (id: string) => {
    setLogs({ id, text: "Loading build logs…" });
    try {
      const token = localStorage.getItem("atlas.token") || "";
      const r = await fetch(`/api/deployments/${id}/logs`, { headers: { authorization: `Bearer ${token}` } });
      const j = await r.json();
      setLogs({ id, text: JSON.stringify(j.logs ?? j, null, 2) });
    } catch (e: any) { setLogs({ id, text: e.message }); }
  };

  const rollback = async (id: string) => {
    if (!window.confirm("Roll production back to this deployment? This affects the live site.")) return;
    try {
      const token = localStorage.getItem("atlas.token") || "";
      const r = await fetch(`/api/deployments/${id}/rollback`, { method: "POST", headers: { authorization: `Bearer ${token}` } });
      const j = await r.json();
      if (!r.ok) throw new Error(j.detail || j.error);
      await reload();
    } catch (e: any) { window.alert(e.message); }
  };

  const liveDeployments: any[] = data?.vercel_live?.deployments || [];

  return (
    <div className="mx-auto max-w-5xl px-5 py-8">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Deployments</h1>
          <p className="mt-1 text-sm text-ink-400">Vercel deployments, build logs and rollbacks through your own connected Vercel account.</p>
        </div>
        {isConnected ? <button className="btn-primary" onClick={() => setShow(true)}>New deployment</button> :
          <Link to="/integrations" className="btn-outline">Connect Vercel</Link>}
      </div>

      {error ? <div className="mb-3"><ErrorNote onRetry={reload}>{error}</ErrorNote></div> : null}
      {!isConnected && !loading ? (
        <div className="mb-4 rounded border border-ink-700 bg-ink-900 px-4 py-3 text-xs leading-relaxed text-ink-400">
          Vercel is not connected. Connect it under <Link to="/integrations" className="text-accent hover:underline">Integrations</Link> to
          list live deployments, read build logs, and trigger or roll back deployments. Atlas will not display simulated deployments.
        </div>
      ) : null}

      {isConnected && liveDeployments.length > 0 ? (
        <section className="mb-6">
          <h2 className="mb-2 text-sm font-semibold">Live from Vercel</h2>
          <div className="overflow-hidden rounded border border-ink-700">
            <table className="w-full">
              <thead className="bg-ink-850"><tr><th className="th">Project</th><th className="th">State</th><th className="th">Target</th><th className="th">URL</th><th className="th">Created</th></tr></thead>
              <tbody className="divide-y divide-ink-700">
                {liveDeployments.map((d) => (
                  <tr key={d.uid} className="hover:bg-ink-900">
                    <td className="td text-xs">{d.name}</td>
                    <td className="td"><Badge tone={d.state === "READY" ? "ok" : d.state === "ERROR" ? "err" : "warn"}>{d.state}</Badge></td>
                    <td className="td text-2xs">{d.target || "preview"}</td>
                    <td className="td font-mono text-2xs">{d.url ? <a className="hover:text-accent" href={`https://${d.url}`} target="_blank" rel="noreferrer">{d.url}</a> : "—"}</td>
                    <td className="td text-2xs text-ink-400">{fmtAgo(new Date(d.createdAt).toISOString())}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      <section>
        <h2 className="mb-2 text-sm font-semibold">Deployments triggered from Atlas</h2>
        {loading ? <div className="flex items-center gap-2 py-6 text-sm text-ink-400"><Spinner /> Loading…</div> :
          (data?.deployments || []).length === 0 ? <Empty title="No deployments yet" hint="Deployments you trigger here are recorded and mirrored to Vercel with their real deployment ID." /> : (
            <div className="overflow-hidden rounded border border-ink-700">
              <table className="w-full">
                <thead className="bg-ink-850"><tr><th className="th">Project</th><th className="th">Status</th><th className="th">Created</th><th className="th">Actions</th></tr></thead>
                <tbody className="divide-y divide-ink-700">
                  {(data?.deployments || []).map((d) => (
                    <tr key={d.id} className="hover:bg-ink-900">
                      <td className="td text-xs">
                        {d.project_ref}
                        {d.url ? <a href={d.url.startsWith("http") ? d.url : `https://${d.url}`} target="_blank" rel="noreferrer" className="ml-2 text-2xs text-accent hover:underline">open ↗</a> : null}
                      </td>
                      <td className="td"><Badge tone={d.status === "READY" || d.status === "ready" ? "ok" : d.status === "ERROR" ? "err" : "warn"}>{d.status}</Badge></td>
                      <td className="td text-2xs text-ink-400">{fmtAgo(d.created_at)}</td>
                      <td className="td">
                        <div className="flex gap-2 text-2xs">
                          <button className="text-ink-400 hover:text-ink-100" onClick={() => showLogs(d.id)}>Build logs</button>
                          <button className="text-ink-400 hover:text-err" onClick={() => rollback(d.id)} disabled={!d.external_id}>Rollback</button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </section>

      <Modal open={show} onClose={() => setShow(false)} title="New Vercel deployment">
        <div className="space-y-3">
          <p className="text-xs leading-relaxed text-ink-400">
            Atlas creates a real deployment using your connected Vercel account and Vercel's GitHub integration. Production
            deployments require confirmation, so this form always asks before triggering.
          </p>
          {modalErr ? <ErrorNote>{modalErr}</ErrorNote> : null}
          <div><label className="label">GitHub repository (owner/name)</label><input className="field text-xs" value={repo} onChange={(e) => setRepo(e.target.value)} placeholder="lowpowermode03-dev/Atlas.ai" /></div>
          <div><label className="label">Git ref</label><input className="field font-mono text-xs" value={ref} onChange={(e) => setRef(e.target.value)} /></div>
          <div className="flex justify-end gap-2">
            <button className="btn-ghost" onClick={() => setShow(false)}>Cancel</button>
            <button className="btn-primary" onClick={deploy} disabled={busy || !repo}>{busy ? "Deploying…" : "Deploy to production"}</button>
          </div>
        </div>
      </Modal>

      <Modal open={Boolean(logs)} onClose={() => setLogs(null)} title="Build logs" wide>
        <pre className="max-h-[60vh] overflow-auto rounded border border-ink-700 bg-ink-950 p-3 font-mono text-2xs text-ink-300">{logs?.text}</pre>
      </Modal>
    </div>
  );
}
