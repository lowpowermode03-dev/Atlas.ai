import React, { useCallback, useEffect, useState } from "react";
import { get, post } from "../lib/api";
import { Badge, Empty, ErrorNote, Modal, Spinner, Tabs } from "../components/ui";
import { Link } from "react-router-dom";
import { fmtAgo } from "../lib/format";

interface Repo { id: number; full_name: string; name: string; private: boolean; description?: string; language?: string; updated_at: string; default_branch: string; html_url: string; stargazers_count: number }

type Tab = "repos" | "pulls" | "issues" | "actions";

export default function Repositories() {
  const [connected, setConnected] = useState<boolean | null>(null);
  const [repos, setRepos] = useState<Repo[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("repos");
  const [selected, setSelected] = useState<Repo | null>(null);
  const [panel, setPanel] = useState<any>(null);
  const [panelBusy, setPanelBusy] = useState(false);
  const [panelErr, setPanelErr] = useState<string | null>(null);
  const [detail, setDetail] = useState<any>(null);
  const [showPr, setShowPr] = useState(false);
  const [prForm, setPrForm] = useState({ title: "", head: "", base: "main", body: "" });
  const [showIssue, setShowIssue] = useState(false);
  const [issueForm, setIssueForm] = useState({ title: "", body: "" });

  const call = useCallback(async (action: string, args: Record<string, unknown> = {}) => {
    const r = await post<{ status: number; body: any }>("/integrations/github/action", { action, ...args });
    return r;
  }, []);

  useEffect(() => {
    get<{ providers: any[] }>("/integrations").then((r) => {
      const gh = r.providers.find((p) => p.id === "github");
      setConnected(Boolean(gh?.connected));
    }).catch((e) => setError(e.detail || e.message));
  }, []);

  useEffect(() => {
    if (!connected) { setLoading(false); return; }
    setLoading(true); setError(null);
    call("list_repos").then((r) => {
      if (r.status !== 200) { setError(r.body?.message || `GitHub returned ${r.status}`); return; }
      setRepos(Array.isArray(r.body) ? r.body : []);
    }).catch((e) => setError(e.detail || e.message)).finally(() => setLoading(false));
  }, [connected, call]);

  const openRepo = async (repo: Repo) => {
    setSelected(repo); setTab("pulls"); setPanel(null); setDetail(null);
    setPanelBusy(true); setPanelErr(null);
    try {
      const [meta, langs, commits] = await Promise.all([
        call("get_repo", { owner: repo.full_name.split("/")[0], repo: repo.name }),
        call("analyze_repo", { owner: repo.full_name.split("/")[0], repo: repo.name }),
        call("list_commits", { owner: repo.full_name.split("/")[0], repo: repo.name }),
      ]);
      setDetail({ meta: meta.body, languages: langs.body?.languages?.body, commits: commits.body });
    } catch (e: any) { setPanelErr(e.detail || e.message); }
    finally { setPanelBusy(false); }
    void loadPanel("pulls", repo);
  };

  const loadPanel = async (t: Tab, repo: Repo) => {
    if (t === "repos") return;
    setTab(t); setPanelBusy(true); setPanelErr(null);
    const owner = repo.full_name.split("/")[0];
    try {
      const map: Record<string, [string, Record<string, unknown>]> = {
        pulls: ["list_prs", { owner, repo: repo.name }],
        issues: ["list_issues", { owner, repo: repo.name }],
        actions: ["list_actions", { owner, repo: repo.name }],
      };
      const [action, args] = map[t];
      const r = await call(action, args);
      if (r.status >= 400) throw new Error(r.body?.message || `GitHub ${r.status}`);
      setPanel(r.body);
    } catch (e: any) { setPanelErr(e.detail || e.message); }
    finally { setPanelBusy(false); }
  };

  const createPr = async () => {
    if (!selected) return;
    const owner = selected.full_name.split("/")[0];
    try {
      const r = await call("create_pr", { owner, repo: selected.name, ...prForm });
      if (r.status >= 400) throw new Error(r.body?.message || `GitHub ${r.status}`);
      setShowPr(false);
      void loadPanel("pulls", selected);
    } catch (e: any) { setPanelErr(e.detail || e.message); }
  };

  const createIssue = async () => {
    if (!selected) return;
    const owner = selected.full_name.split("/")[0];
    try {
      const r = await call("create_issue", { owner, repo: selected.name, title: issueForm.title, body: issueForm.body });
      if (r.status >= 400) throw new Error(r.body?.message || `GitHub ${r.status}`);
      setShowIssue(false);
      void loadPanel("issues", selected);
    } catch (e: any) { setPanelErr(e.detail || e.message); }
  };

  if (connected === false) {
    return (
      <div className="mx-auto max-w-3xl px-5 py-10">
        <Empty title="GitHub is not connected" hint="Connect GitHub with a personal access token (or OAuth) to browse repositories, create branches, open pull requests, review code and inspect Actions." />
        <div className="mt-4 text-center"><Link to="/integrations" className="btn-primary">Connect GitHub</Link></div>
      </div>
    );
  }

  // GitHub returns a bare array for PRs/issues and { workflow_runs: [...] } for Actions.
  const items: any[] = Array.isArray(panel) ? panel : (panel?.workflow_runs || panel?.items || []);

  return (
    <div className="mx-auto max-w-6xl px-5 py-8 lg:px-8">
      <div className="mb-4 flex items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Repositories</h1>
          <p className="mt-1 max-w-2xl text-sm text-ink-400">Real GitHub operations through your connected account. Every action is an official API call.</p>
        </div>
        <Badge tone="ok"><span className="mr-1 h-1.5 w-1.5 rounded-full bg-ok" /> GitHub</Badge>
      </div>

      {error ? <div className="mb-3"><ErrorNote>{error}</ErrorNote></div> : null}

      <div className="flex gap-4">
        <div className={`${selected ? "hidden lg:block" : ""} w-full lg:w-80 shrink-0`}>
          {loading ? <div className="flex items-center gap-2 py-6 text-sm text-ink-400"><Spinner /> Loading repositories…</div> :
            repos.length === 0 ? <Empty title="No repositories" hint="Your GitHub token may not have repository scope." /> : (
              <div className="max-h-[calc(100vh-220px)] space-y-1.5 overflow-y-auto pr-1">
                {repos.map((r) => (
                  <button key={r.id} onClick={() => void openRepo(r)}
                    className={`w-full rounded-md border px-3 py-2 text-left transition-colors ${selected?.id === r.id ? "border-accent/50 bg-accent/10" : "border-ink-700 hover:border-ink-500 hover:bg-ink-900"}`}>
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-sm text-ink-100">{r.name}</span>
                      {r.private ? <Badge tone="neutral">private</Badge> : null}
                    </div>
                    <p className="truncate text-2xs text-ink-500">{r.full_name}</p>
                    <div className="mt-1 flex items-center gap-2 text-2xs text-ink-500">
                      {r.language ? <span>{r.language}</span> : null}
                      <span>★ {r.stargazers_count}</span>
                      <span className="ml-auto">{fmtAgo(r.updated_at)}</span>
                    </div>
                  </button>
                ))}
              </div>
            )}
        </div>

        {selected ? (
          <div className="min-w-0 flex-1">
            <div className="panel mb-3 p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <a href={selected.html_url} target="_blank" rel="noreferrer" className="text-sm font-medium text-ink-100 hover:text-accent">{selected.full_name}</a>
                  <p className="mt-0.5 max-w-xl text-2xs text-ink-400">{detail?.meta?.description || selected.description || "No description"}</p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    <span className="chip">default: {detail?.meta?.default_branch || selected.default_branch}</span>
                    {detail?.meta?.open_issues_count !== undefined ? <span className="chip">{detail.meta.open_issues_count} open issues</span> : null}
                    {detail?.languages ? Object.entries(detail.languages).slice(0, 4).map(([l, b]) => <span key={l} className="chip">{l} {Math.round(Number(b) / 1024)}KB</span>) : null}
                  </div>
                </div>
                <div className="flex gap-1.5">
                  <button className="btn-outline text-xs" onClick={() => { setShowPr(true); setPrForm((f) => ({ ...f, base: detail?.meta?.default_branch || selected.default_branch })); }}>New PR</button>
                  <button className="btn-outline text-xs" onClick={() => setShowIssue(true)}>New issue</button>
                  <button className="btn-ghost text-xs" onClick={() => setSelected(null)}>Close</button>
                </div>
              </div>
            </div>

            <Tabs value={tab} onChange={(t) => selected && void loadPanel(t, selected)}
              tabs={[{ id: "repos", label: "Overview" }, { id: "pulls", label: "Pull requests" }, { id: "issues", label: "Issues" }, { id: "actions", label: "Actions" }]} />

            <div className="mt-3">
              {panelErr ? <div className="mb-2"><ErrorNote>{panelErr}</ErrorNote></div> : null}
              {panelBusy ? <div className="flex items-center gap-2 py-6 text-xs text-ink-400"><Spinner /> Fetching from GitHub…</div> : null}
              {tab === "repos" ? (
                <div className="grid gap-3 md:grid-cols-2">
                  <div className="panel p-3">
                    <p className="label">Recent commits</p>
                    <ul className="space-y-1.5">
                      {(detail?.commits || []).slice(0, 8).map((c: any) => (
                        <li key={c.sha} className="border-b border-ink-800 pb-1.5 text-2xs">
                          <span className="font-mono text-ink-500">{c.sha?.slice(0, 7)}</span>
                          <span className="ml-1.5 text-ink-200">{c.commit?.message?.split("\n")[0]}</span>
                          <span className="mt-0.5 block text-ink-500">{c.commit?.author?.name} · {fmtAgo(c.commit?.author?.date)}</span>
                        </li>
                      ))}
                      {!detail?.commits?.length ? <li className="text-2xs text-ink-500">No commits returned.</li> : null}
                    </ul>
                  </div>
                  <div className="panel p-3">
                    <p className="label">Repository analysis</p>
                    <p className="text-2xs leading-relaxed text-ink-400">
                      Language breakdown, commit velocity and contributor data come from GitHub's official endpoints. Use Codex to act on
                      a repository: browse files, open branches, edit code, and raise pull requests.
                    </p>
                    <Link to={`/codex`} className="btn-outline mt-3 text-xs">Open in Codex</Link>
                  </div>
                </div>
              ) : tab === "pulls" ? (
                <div className="overflow-hidden rounded border border-ink-700">
                  <table className="w-full">
                    <thead className="bg-ink-850"><tr><th className="th">#</th><th className="th">Title</th><th className="th">Branch</th><th className="th">Updated</th></tr></thead>
                    <tbody className="divide-y divide-ink-700">
                      {items.map((pr: any) => (
                        <tr key={pr.number || pr.id} className="hover:bg-ink-900">
                          <td className="td font-mono text-xs">{pr.number ?? pr.id}</td>
                          <td className="td"><span className="text-xs text-ink-100">{pr.title || pr.name}</span>{pr.draft ? <Badge tone="neutral">draft</Badge> : null}</td>
                          <td className="td font-mono text-2xs">{pr.head?.ref || pr.ref}<span className="text-ink-500"> → {pr.base?.ref || "base"}</span></td>
                          <td className="td text-2xs text-ink-400">{fmtAgo(pr.updated_at)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {items.length === 0 && !panelBusy ? <Empty title="No open pull requests" /> : null}
                </div>
              ) : tab === "issues" ? (
                <div className="overflow-hidden rounded border border-ink-700">
                  <table className="w-full">
                    <thead className="bg-ink-850"><tr><th className="th">#</th><th className="th">Title</th><th className="th">State</th><th className="th">Created</th></tr></thead>
                    <tbody className="divide-y divide-ink-700">
                      {items.map((is: any) => (
                        <tr key={is.number || is.id} className="hover:bg-ink-900">
                          <td className="td font-mono text-xs">{is.number ?? is.id}</td>
                          <td className="td text-xs text-ink-100">{is.title || is.name}</td>
                          <td className="td">{is.state ? <Badge tone={is.state === "open" ? "ok" : "neutral"}>{is.state}</Badge> : null}</td>
                          <td className="td text-2xs text-ink-400">{fmtAgo(is.created_at)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {items.length === 0 && !panelBusy ? <Empty title="No issues" /> : null}
                </div>
              ) : (
                <div className="overflow-hidden rounded border border-ink-700">
                  <table className="w-full">
                    <thead className="bg-ink-850"><tr><th className="th">Workflow</th><th className="th">Status</th><th className="th">Conclusion</th><th className="th">Started</th></tr></thead>
                    <tbody className="divide-y divide-ink-700">
                      {items.map((w: any) => (
                        <tr key={w.id} className="hover:bg-ink-900">
                          <td className="td text-xs">{w.name || w.display_title || w.head_branch}</td>
                          <td className="td"><Badge tone={w.status === "completed" ? "neutral" : "warn"}>{w.status}</Badge></td>
                          <td className="td"><span className={w.conclusion === "success" ? "text-ok" : w.conclusion === "failure" ? "text-err" : "text-ink-400"}>{w.conclusion || "—"}</span></td>
                          <td className="td text-2xs text-ink-400">{fmtAgo(w.run_started_at || w.created_at)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {items.length === 0 && !panelBusy ? <Empty title="No workflow runs" /> : null}
                </div>
              )}
            </div>
          </div>
        ) : !loading && repos.length > 0 ? (
          <div className="hidden flex-1 items-center justify-center lg:flex"><Empty title="Select a repository" hint="Choose a repository to inspect commits, pull requests, issues and Actions runs." /></div>
        ) : null}
      </div>

      <Modal open={showPr} onClose={() => setShowPr(false)} title="Open pull request">
        <div className="space-y-2.5">
          <div><label className="label">Title</label><input className="field" value={prForm.title} onChange={(e) => setPrForm({ ...prForm, title: e.target.value })} /></div>
          <div className="grid grid-cols-2 gap-2">
            <div><label className="label">Head branch</label><input className="field font-mono text-xs" value={prForm.head} onChange={(e) => setPrForm({ ...prForm, head: e.target.value })} /></div>
            <div><label className="label">Base branch</label><input className="field font-mono text-xs" value={prForm.base} onChange={(e) => setPrForm({ ...prForm, base: e.target.value })} /></div>
          </div>
          <div><label className="label">Description</label><textarea className="field h-24" value={prForm.body} onChange={(e) => setPrForm({ ...prForm, body: e.target.value })} /></div>
          <div className="flex justify-end gap-2"><button className="btn-ghost" onClick={() => setShowPr(false)}>Cancel</button><button className="btn-primary" onClick={createPr} disabled={!prForm.title || !prForm.head}>Create PR</button></div>
        </div>
      </Modal>

      <Modal open={showIssue} onClose={() => setShowIssue(false)} title="Create issue">
        <div className="space-y-2.5">
          <div><label className="label">Title</label><input className="field" value={issueForm.title} onChange={(e) => setIssueForm({ ...issueForm, title: e.target.value })} /></div>
          <div><label className="label">Body</label><textarea className="field h-28" value={issueForm.body} onChange={(e) => setIssueForm({ ...issueForm, body: e.target.value })} /></div>
          <div className="flex justify-end gap-2"><button className="btn-ghost" onClick={() => setShowIssue(false)}>Cancel</button><button className="btn-primary" onClick={createIssue} disabled={!issueForm.title}>Create issue</button></div>
        </div>
      </Modal>
    </div>
  );
}
