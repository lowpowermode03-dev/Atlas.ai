import React, { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { del, get, post } from "../lib/api";
import { useApi } from "../lib/useApi";
import { Badge, Empty, ErrorNote, Modal, Spinner } from "../components/ui";
import { fmtAgo, fmtBytes } from "../lib/format";

interface Project { id: string; name: string; description?: string; created_at: string; file_count?: number; bytes?: number }
interface FileEntry { path: string; size: number }

export function ProjectDetail({ id }: { id: string }) {
  const nav = useNavigate();
  const { data, error, loading } = useApi<{ files: FileEntry[] }>(`/projects/${id}/files`, [id]);
  const { data: proj } = useApi<{ project: Project }>(`/projects/${id}`, [id]);
  const files = data?.files || [];
  const bytes = files.reduce((a, f) => a + (f.size || 0), 0);
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold">{proj?.project.name || "Project"}</h2>
          <p className="text-2xs text-ink-400">{files.length} files · {fmtBytes(bytes)} · created {fmtAgo(proj?.project.created_at)}</p>
        </div>
        <div className="flex gap-2">
          <Link to={`/codex?project=${id}`} className="btn-primary">Open in Codex</Link>
          <button className="btn-outline" onClick={async () => {
            if (!window.confirm("Delete this project and all its files?")) return;
            await del(`/projects/${id}`).catch(() => {});
            nav("/projects");
          }}>Delete</button>
        </div>
      </div>
      {error ? <ErrorNote>{error}</ErrorNote> : null}
      {loading ? <div className="flex items-center gap-2 py-6 text-xs text-ink-400"><Spinner /> Loading files…</div> :
        files.length === 0 ? <Empty title="No files in this project" hint="Open the project in Codex to create files or let the agent generate them." /> : (
          <div className="overflow-hidden rounded border border-ink-700">
            <table className="w-full">
              <thead className="bg-ink-850"><tr><th className="th">Path</th><th className="th">Size</th></tr></thead>
              <tbody className="divide-y divide-ink-700">
                {files.map((f) => (
                  <tr key={f.path} className="hover:bg-ink-900">
                    <td className="td font-mono text-xs"><Link to={`/codex?project=${id}`} className="hover:text-accent">{f.path}</Link></td>
                    <td className="td text-xs">{fmtBytes(f.size)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
    </div>
  );
}

export default function Projects() {
  const { projectId } = useParams();
  const { data, error, loading, reload } = useApi<{ projects: Project[] }>("/projects");
  const [show, setShow] = useState(false);
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const nav = useNavigate();
  const projects = data?.projects || [];

  const create = async () => {
    if (!name.trim()) return;
    try {
      const r = await post<{ project: Project }>("/projects", { name: name.trim(), description: desc.trim() });
      setShow(false); setName(""); setDesc("");
      await reload();
      nav(`/codex?project=${r.project.id}`);
    } catch (e: any) { setErr(e.detail || e.message); }
  };

  if (projectId) {
    return <div className="mx-auto max-w-5xl px-5 py-8">{<ProjectDetail id={projectId} />}</div>;
  }

  return (
    <div className="mx-auto max-w-5xl px-5 py-8">
      <div className="mb-5 flex items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Projects</h1>
          <p className="mt-1 text-sm text-ink-400">Workspaces Codex can index, edit, test and reason about as a whole repository.</p>
        </div>
        <button className="btn-primary" onClick={() => setShow(true)}>+ New project</button>
      </div>
      {error ? <div className="mb-3"><ErrorNote onRetry={reload}>{error}</ErrorNote></div> : null}
      {err ? <div className="mb-3"><ErrorNote>{err}</ErrorNote></div> : null}
      {loading ? <div className="flex items-center gap-2 py-8 text-sm text-ink-400"><Spinner /> Loading…</div> :
        projects.length === 0 ? (
          <Empty title="No projects yet" hint="Create a project to start a workspace. Codex can generate a full application into an empty project." />
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {projects.map((p) => (
              <div key={p.id} className="panel flex flex-col p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{p.name}</p>
                    <p className="mt-0.5 line-clamp-2 text-2xs text-ink-400">{p.description || "No description"}</p>
                  </div>
                  <Badge tone="neutral">{fmtAgo(p.created_at)}</Badge>
                </div>
                <div className="mt-3 flex gap-2">
                  <Link to={`/codex?project=${p.id}`} className="btn-outline text-xs">Open in Codex</Link>
                  <Link to={`/projects/${p.id}`} className="btn-ghost text-xs">Details</Link>
                </div>
              </div>
            ))}
          </div>
        )}

      <Modal open={show} onClose={() => setShow(false)} title="New project">
        <div className="space-y-3">
          <div><label className="label">Name</label><input className="field" value={name} onChange={(e) => setName(e.target.value)} placeholder="payment-service" /></div>
          <div><label className="label">Description</label><input className="field" value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="Optional" /></div>
          <div className="flex justify-end gap-2"><button className="btn-ghost" onClick={() => setShow(false)}>Cancel</button><button className="btn-primary" onClick={create}>Create</button></div>
        </div>
      </Modal>
    </div>
  );
}
