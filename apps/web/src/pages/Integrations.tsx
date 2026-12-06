import React, { useMemo, useState } from "react";
import { del, post } from "../lib/api";
import { useApi } from "../lib/useApi";
import { Badge, Empty, ErrorNote, Modal, Spinner } from "../components/ui";

interface Field { key: string; label: string; secret?: boolean; required?: boolean }
interface Provider { id: string; name: string; category: string; description: string; auth: string; docs_url: string; credential_fields: Field[]; connected: boolean; status: string | null }

const CATEGORY_LABEL: Record<string, string> = {
  "source-control": "Source control", deployment: "Deployment", database: "Database & storage", cloud: "Cloud",
  containers: "Containers", observability: "Observability", "project-management": "Project management", communication: "Communication",
};

export default function Integrations() {
  const { data, error, loading, reload } = useApi<{ providers: Provider[] }>("/integrations");
  const [category, setCategory] = useState<string>("all");
  const [active, setActive] = useState<Provider | null>(null);
  const [creds, setCreds] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [modalErr, setModalErr] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const providers = data?.providers || [];
  const categories = useMemo(() => ["all", ...Array.from(new Set(providers.map((p) => p.category)))], [providers]);
  const visible = providers.filter((p) => category === "all" || p.category === category);
  const connectedCount = providers.filter((p) => p.connected).length;

  const connect = async () => {
    if (!active) return;
    setBusy(true); setModalErr(null);
    try {
      const r = await post<{ detail: string }>("/integrations/connect", { provider: active.id, credentials: creds });
      setNotice(`${active.name} connected. ${r.detail}`);
      setActive(null); setCreds({});
      await reload();
    } catch (e: any) { setModalErr(e.detail || e.message); }
    finally { setBusy(false); }
  };

  const disconnect = async (p: Provider) => {
    if (!window.confirm(`Disconnect ${p.name}? Atlas will delete the stored credentials.`)) return;
    try { await del(`/integrations/${p.id}`); await reload(); }
    catch (e: any) { setNotice(e.detail || e.message); }
  };

  return (
    <div className="mx-auto max-w-6xl px-5 py-8 lg:px-8">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Integrations</h1>
          <p className="mt-1 max-w-2xl text-sm text-ink-400">
            Official provider APIs with credentials you authorize. Atlas encrypts stored credentials with AES-256-GCM and
            validates every connection against the provider before saving it. No AI provider keys are ever required.
          </p>
        </div>
        <Badge tone={connectedCount ? "ok" : "neutral"}>{connectedCount} connected</Badge>
      </div>

      {notice ? <div className="mb-3 rounded border border-ok/30 bg-ok/10 px-3 py-2 text-xs text-ok" onClick={() => setNotice(null)}>{notice}</div> : null}
      {error ? <div className="mb-3"><ErrorNote onRetry={reload}>{error}</ErrorNote></div> : null}

      <div className="mb-4 flex flex-wrap gap-1">
        {categories.map((c) => (
          <button key={c} onClick={() => setCategory(c)}
            className={`rounded border px-2.5 py-1 text-2xs ${category === c ? "border-accent/50 bg-accent/10 text-[#9db9ff]" : "border-ink-700 text-ink-400 hover:text-ink-200"}`}>
            {c === "all" ? "All" : CATEGORY_LABEL[c] || c}
          </button>
        ))}
      </div>

      {loading ? <div className="flex items-center gap-2 py-8 text-sm text-ink-400"><Spinner /> Loading providers…</div> : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {visible.map((p) => (
            <div key={p.id} className="panel flex flex-col p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-sm font-medium text-ink-100">{p.name}</p>
                  <p className="text-2xs uppercase tracking-wide text-ink-500">{CATEGORY_LABEL[p.category] || p.category}</p>
                </div>
                {p.connected ? <Badge tone="ok">connected</Badge> : <Badge tone="neutral">not connected</Badge>}
              </div>
              <p className="mt-2 flex-1 text-xs leading-relaxed text-ink-400">{p.description}</p>
              <div className="mt-3 flex items-center gap-2">
                {p.connected ? (
                  <>
                    <button className="btn-outline text-xs" onClick={() => { setActive(p); setCreds({}); setModalErr(null); }}>Update credentials</button>
                    <button className="btn-ghost text-xs text-err" onClick={() => disconnect(p)}>Disconnect</button>
                  </>
                ) : (
                  <button className="btn-primary text-xs" onClick={() => { setActive(p); setCreds({}); setModalErr(null); }}>Connect</button>
                )}
                <a href={p.docs_url} target="_blank" rel="noreferrer" className="ml-auto text-2xs text-ink-500 hover:text-accent">Docs ↗</a>
              </div>
            </div>
          ))}
        </div>
      )}

      {visible.length === 0 && !loading ? <Empty title="No providers in this category" /> : null}

      <div className="panel mt-6 p-4">
        <h3 className="text-sm font-semibold">Credential handling</h3>
        <ul className="mt-2 space-y-1 text-xs leading-relaxed text-ink-400">
          <li>ATLAS validates each credential by calling the provider's identity endpoint before storing anything. Invalid credentials are rejected.</li>
          <li>Credentials are encrypted with AES-256-GCM using a server-side key (<span className="font-mono">TOKEN_ENCRYPTION_KEY</span>) and are never returned to the browser.</li>
          <li>Every action is a real request to the official API. If the provider errors, the error is surfaced verbatim — Atlas does not synthesize successes.</li>
          <li>GitHub supports both personal access tokens and OAuth (set <span className="font-mono">GITHUB_CLIENT_ID</span> / <span className="font-mono">GITHUB_CLIENT_SECRET</span> to enable the OAuth flow).</li>
        </ul>
      </div>

      <Modal open={Boolean(active)} onClose={() => setActive(null)} title={active ? `Connect ${active.name}` : ""}>
        {active ? (
          <div className="space-y-3">
            <p className="text-xs leading-relaxed text-ink-400">{active.description}</p>
            {modalErr ? <ErrorNote>{modalErr}</ErrorNote> : null}
            {active.credential_fields.map((f) => (
              <div key={f.key}>
                <label className="label">{f.label}{f.required ? <span className="text-err"> *</span> : null}</label>
                <input className="field font-mono text-xs" type={f.secret ? "password" : "text"} autoComplete="off"
                  value={creds[f.key] || ""} onChange={(e) => setCreds((p) => ({ ...p, [f.key]: e.target.value }))} />
              </div>
            ))}
            <p className="text-2xs leading-relaxed text-ink-500">
              Atlas will call <span className="font-mono">{active.auth === "bearer" ? "the provider's authenticated endpoint" : "the provider's official API"}</span> to verify this credential before storing it encrypted.
            </p>
            <div className="flex justify-end gap-2">
              <button className="btn-ghost" onClick={() => setActive(null)}>Cancel</button>
              <button className="btn-primary" onClick={connect} disabled={busy}>
                {busy ? <><Spinner className="h-3 w-3" /> Validating…</> : "Validate & save"}
              </button>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
