import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Editor from "@monaco-editor/react";
import { useSearchParams } from "react-router-dom";
import { del, get, post, put } from "../lib/api";
import { useHealth } from "../lib/serviceStatus";
import { Badge, Empty, ErrorNote, Modal, Spinner, StatusDot } from "../components/ui";
import { Markdown } from "../components/Markdown";
import { ATLAS_THEME, langFor, isImagePath } from "../lib/editor";

type Mode = "ask" | "agent" | "plan" | "edit" | "debug" | "review" | "architect";
const MODES: { id: Mode; label: string; hint: string }[] = [
  { id: "ask", label: "Ask", hint: "Answer questions about the project without modifying files." },
  { id: "plan", label: "Plan", hint: "Produce an implementation plan with steps, files and risks." },
  { id: "edit", label: "Edit", hint: "Make targeted file edits from the task description." },
  { id: "agent", label: "Agent", hint: "Full loop: inspect, plan, edit, install, test, debug, review, summarize." },
  { id: "debug", label: "Debug", hint: "Diagnose failures from logs and propose or apply fixes." },
  { id: "review", label: "Review", hint: "Review changes for correctness, safety and style." },
  { id: "architect", label: "Architect", hint: "Design system architecture and module boundaries." },
];

interface Project { id: string; name: string; description?: string; created_at: string }
interface FileEntry { path: string; size: number; updated_at?: string }
interface AgentEvent { type: string; [k: string]: any }
interface Confirmation { id: string; action: string; detail: string }

function FileTree({ files, current, onOpen }: { files: FileEntry[]; current: string | null; onOpen: (p: string) => void }) {
  const [filter, setFilter] = useState("");
  const tree = useMemo(() => {
    const roots: any[] = [];
    const map = new Map<string, any>();
    for (const f of files) {
      if (filter && !f.path.toLowerCase().includes(filter.toLowerCase())) continue;
      const parts = f.path.split("/");
      let acc = "";
      let level = map;
      parts.forEach((part, i) => {
        acc = acc ? `${acc}/${part}` : part;
        if (!level.has(acc)) level.set(acc, { name: part, path: acc, children: new Map(), isFile: i === parts.length - 1 });
        level = level.get(acc).children;
      });
    }
    for (const v of map.values()) roots.push(v);
    return roots;
  }, [files, filter]);

  const Node = ({ node, depth }: { node: any; depth: number }) => {
    const [open, setOpen] = useState(true);
    const kids = node.children && node.children.size > 0;
    return (
      <div>
        <button
          onClick={() => (node.isFile ? onOpen(node.path) : setOpen((v) => !v))}
          className={`flex w-full items-center gap-1 rounded px-1.5 py-0.5 text-left text-xs hover:bg-ink-800 ${current === node.path ? "bg-ink-800 text-ink-100" : "text-ink-300"}`}
          style={{ paddingLeft: 6 + depth * 10 }}
        >
          <span className="w-3 shrink-0 text-2xs text-ink-500">{kids ? (open ? "▾" : "▸") : isImagePath(node.path) ? "▣" : "·"}</span>
          <span className="truncate">{node.name}</span>
        </button>
        {kids && open ? <div>{[...node.children.values()].sort((a, b) => Number(a.isFile) - Number(b.isFile) || a.name.localeCompare(b.name)).map((c: any) => <Node key={c.path} node={c} depth={depth + 1} />)}</div> : null}
      </div>
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="p-1.5">
        <input className="field py-1 text-2xs" placeholder="Filter files" value={filter} onChange={(e) => setFilter(e.target.value)} />
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-1 pb-2">
        {files.length === 0 ? <p className="px-2 py-3 text-2xs text-ink-500">No files yet. Create one with the + button.</p> :
          tree.map((n) => <Node key={n.path} node={n} depth={0} />)}
      </div>
    </div>
  );
}

export default function Codex() {
  const { health } = useHealth();
  const [params] = useSearchParams();
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectId, setProjectId] = useState<string | null>(params.get("project"));
  const [files, setFiles] = useState<FileEntry[]>([]);
  const [openFiles, setOpenFiles] = useState<string[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [contents, setContents] = useState<Record<string, string>>({});
  const [dirty, setDirty] = useState<Record<string, boolean>>({});
  const [loadingFile, setLoadingFile] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newPath, setNewPath] = useState("");
  const [showNewProject, setShowNewProject] = useState(false);
  const [newProjectName, setNewProjectName] = useState("");

  // Panels
  const [bottomTab, setBottomTab] = useState<"agent" | "terminal" | "search" | "deps">("agent");
  const [bottomOpen, setBottomOpen] = useState(true);
  const [mode, setMode] = useState<Mode>("agent");
  const [task, setTask] = useState("");
  const [events, setEvents] = useState<AgentEvent[]>([]);
  const [running, setRunning] = useState(false);
  const [confirmAsk, setConfirmAsk] = useState<Confirmation | null>(null);
  const [cmd, setCmd] = useState("npm test");
  const [termOut, setTermOut] = useState<string>("");
  const [termBusy, setTermBusy] = useState(false);
  const [searchQ, setSearchQ] = useState("");
  const [searchRes, setSearchRes] = useState<any[]>([]);
  const [deps, setDeps] = useState<any>(null);
  const [diff, setDiff] = useState<{ path: string; before: string; after: string } | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const serving = Boolean(health?.inference.native_available);
  const project = projects.find((p) => p.id === projectId) || null;

  useEffect(() => {
    get<{ projects: Project[] }>("/projects").then((r) => {
      setProjects(r.projects);
      if (!projectId && r.projects.length) setProjectId(r.projects[0].id);
    }).catch((e) => setError(e.detail || e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadFiles = useCallback(async (id: string) => {
    try {
      const r = await get<{ files: FileEntry[] }>(`/projects/${id}/files`);
      setFiles(r.files);
    } catch (e: any) { setError(e.detail || e.message); }
  }, []);

  useEffect(() => {
    if (!projectId) { setFiles([]); setOpenFiles([]); setActive(null); return; }
    setOpenFiles([]); setActive(null); setContents({}); setEvents([]); setDeps(null);
    void loadFiles(projectId);
  }, [projectId, loadFiles]);

  const openFile = async (path: string) => {
    setActive(path);
    setOpenFiles((p) => (p.includes(path) ? p : [...p, path]));
    if (contents[path] !== undefined) return;
    setLoadingFile(true);
    try {
      const r = await get<{ file: { content: string } }>(`/projects/${projectId}/files/${path.split("/").map(encodeURIComponent).join("/")}`);
      setContents((p) => ({ ...p, [path]: r.file.content }));
    } catch (e: any) { setError(e.detail || e.message); }
    finally { setLoadingFile(false); }
  };

  const closeTab = (path: string) => {
    setOpenFiles((p) => p.filter((x) => x !== path));
    if (active === path) setActive(openFiles.filter((x) => x !== path).slice(-1)[0] || null);
  };

  const save = async () => {
    if (!active || !projectId) return;
    setSaving(true); setError(null);
    try {
      const path = active.split("/").map(encodeURIComponent).join("/");
      await put(`/projects/${projectId}/files/${path}`, { content: contents[active] ?? "" });
      setDirty((d) => ({ ...d, [active]: false }));
      void loadFiles(projectId);
    } catch (e: any) { setError(e.detail || e.message); }
    finally { setSaving(false); }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "s") { e.preventDefault(); void save(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, contents, projectId]);

  const createFile = async () => {
    if (!projectId || !newPath.trim()) return;
    const path = newPath.trim().replace(/^\/+/, "");
    try {
      await put(`/projects/${projectId}/files/${path.split("/").map(encodeURIComponent).join("/")}`, { content: "" });
      setCreating(false); setNewPath("");
      await loadFiles(projectId);
      void openFile(path);
    } catch (e: any) { setError(e.detail || e.message); }
  };

  const deleteFile = async () => {
    if (!projectId || !active) return;
    if (!window.confirm(`Delete ${active}? This cannot be undone.`)) return;
    await del(`/projects/${projectId}/files/${active.split("/").map(encodeURIComponent).join("/")}`).catch(() => {});
    setOpenFiles((p) => p.filter((x) => x !== active));
    setActive(null); void loadFiles(projectId);
  };

  const createProject = async () => {
    if (!newProjectName.trim()) return;
    try {
      const r = await post<{ project: Project }>("/projects", { name: newProjectName.trim() });
      setProjects((p) => [r.project, ...p]);
      setProjectId(r.project.id);
      setShowNewProject(false); setNewProjectName("");
    } catch (e: any) { setError(e.detail || e.message); }
  };

  // --- Agent ---
  const runAgent = async () => {
    if (!projectId || !task.trim()) return;
    setRunning(true); setEvents([]); setBottomOpen(true); setBottomTab("agent");
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const token = localStorage.getItem("atlas.token") || "";
      const res = await fetch("/api/agent/sessions", {
        method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ project_id: projectId, mode, task, model: "atlas-codex" }), signal: controller.signal,
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.detail || j.error || `Agent failed (${res.status})`);
      }
      const reader = res.body!.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const parts = buf.split("\n\n"); buf = parts.pop() || "";
        for (const part of parts) {
          const line = part.split("\n").find((l) => l.startsWith("data:"));
          if (!line) continue;
          const payload = line.slice(5).trim();
          if (payload === "[DONE]") continue;
          try {
            const ev = JSON.parse(payload) as AgentEvent;
            setEvents((p) => [...p, ev]);
            if (ev.type === "confirmation_required") setConfirmAsk({ id: String(ev.id), action: String(ev.action), detail: String(ev.detail || "") });
            if (ev.type === "file_written" || ev.type === "file_deleted") void loadFiles(projectId);
          } catch { /* ignore */ }
        }
      }
    } catch (e: any) {
      if (e.name !== "AbortError") setEvents((p) => [...p, { type: "error", message: e.message }]);
    } finally { setRunning(false); abortRef.current = null; }
  };

  const answerConfirm = async (approved: boolean) => {
    const c = confirmAsk; setConfirmAsk(null);
    if (!c) return;
    try {
      await post(`/agent/sessions/${c.id}/confirm`, { approved });
      setEvents((p) => [...p, { type: "confirmation", approved, action: c.action }]);
    } catch (e: any) { setError(e.detail || e.message); }
  };

  const runTerminal = async () => {
    if (!projectId || !cmd.trim()) return;
    setTermBusy(true); setTermOut("");
    const [command, ...args] = cmd.trim().split(/\s+/);
    try {
      const r = await post<any>(`/projects/${projectId}/terminal`, { command, args });
      setTermOut(`$ ${cmd}\n${r.stdout || ""}${r.stderr ? `\n[stderr]\n${r.stderr}` : ""}\n[exit ${r.exit_code}]\n${r.cwd_note || ""}`);
    } catch (e: any) { setTermOut(`$ ${cmd}\n${e.detail || e.message}`); }
    finally { setTermBusy(false); }
  };

  const runSearch = async () => {
    if (!projectId || !searchQ.trim()) return;
    try {
      const r = await get<any>(`/projects/${projectId}/search?q=${encodeURIComponent(searchQ)}`);
      setSearchRes(r.results || []);
    } catch (e: any) { setError(e.detail || e.message); }
  };

  const loadDeps = async () => {
    if (!projectId) return;
    try { setDeps(await get(`/projects/${projectId}/dependencies`)); } catch (e: any) { setError(e.detail || e.message); }
  };

  useEffect(() => { setBottomTab("agent"); }, [projectId]);

  const evRender = (e: AgentEvent, i: number) => {
    const head = <span className="mr-2 rounded bg-ink-800 px-1.5 py-0.5 font-mono text-2xs text-ink-300">{e.type}</span>;
    if (e.type === "architecture" || e.type === "answer" || e.type === "plan" || e.type === "summary" || e.type === "review") {
      return <div key={i} className="border-b border-ink-800 py-2">{head}<div className="mt-1.5 text-xs"><Markdown text={String(e.summary || e.text || e.plan || "")} /></div></div>;
    }
    if (e.type === "tool") {
      return <div key={i} className="border-b border-ink-800 py-1.5 text-xs">{head}<span className="font-mono text-ink-300">{String(e.name)}</span><span className="ml-2 text-ink-500">{String(e.detail || "")}</span></div>;
    }
    if (e.type === "file_written") {
      return <div key={i} className="border-b border-ink-800 py-1.5 text-xs">{head}
        <span className="font-mono text-ok">{String(e.path)}</span>
        {e.applied ? <span className="ml-2 text-2xs text-ink-500">applied</span> : null}
        {typeof e.before === "string" && typeof e.after === "string" ? (
          <button className="ml-2 text-2xs text-accent hover:underline" onClick={() => setDiff({ path: String(e.path), before: String(e.before), after: String(e.after) })}>view diff</button>
        ) : null}
      </div>;
    }
    if (e.type === "error") {
      return <div key={i} className="border-b border-ink-800 py-1.5 text-xs text-err">{head}{String(e.message)}</div>;
    }
    if (e.type === "confirmation_required") {
      return <div key={i} className="border-b border-ink-800 py-1.5 text-xs text-warn">{head}waiting for confirmation: {String(e.action)}</div>;
    }
    return <div key={i} className="border-b border-ink-800 py-1.5 text-2xs">{head}<span className="text-ink-400">{JSON.stringify({ ...e, type: undefined })}</span></div>;
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Top bar */}
      <div className="flex flex-wrap items-center gap-2 border-b border-ink-700 px-3 py-1.5">
        <span className="text-sm font-semibold">Atlas Codex</span>
        <Badge tone={serving ? "ok" : "warn"}>{serving ? "codex serving" : "codex not serving"}</Badge>
        <select className="field max-w-[220px] py-1 text-xs" value={projectId || ""} onChange={(e) => setProjectId(e.target.value || null)}>
          <option value="">Select a project…</option>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <button className="btn-ghost text-xs" onClick={() => setShowNewProject(true)}>+ Project</button>
        {projectId ? <button className="btn-ghost text-xs" onClick={() => setCreating(true)}>+ File</button> : null}
        {active ? <button className="btn-ghost text-xs text-err" onClick={deleteFile}>Delete file</button> : null}
        <div className="ml-auto flex items-center gap-2">
          {active && dirty[active] ? <Badge tone="warn">unsaved</Badge> : null}
          <button className="btn-outline text-xs" onClick={save} disabled={!active || saving || !dirty[active]}>{saving ? "Saving…" : "Save ⌘S"}</button>
        </div>
      </div>

      {error ? <div className="px-3 pt-2"><ErrorNote onRetry={() => setError(null)}>{error}</ErrorNote></div> : null}

      <div className="flex min-h-0 flex-1">
        {/* File explorer */}
        <aside className="hidden w-56 shrink-0 flex-col border-r border-ink-700 md:flex">
          <div className="border-b border-ink-700 px-2.5 py-1.5 text-2xs font-semibold uppercase tracking-wide text-ink-400">
            Explorer {project ? <span className="ml-1 normal-case text-ink-500">· {files.length} files</span> : null}
          </div>
          {projectId ? <FileTree files={files} current={active} onOpen={openFile} /> : (
            <div className="p-3 text-2xs leading-relaxed text-ink-500">Select or create a project to open its workspace.</div>
          )}
        </aside>

        {/* Editor + bottom panel */}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex min-h-0 flex-1 flex-col">
            {openFiles.length > 0 ? (
              <>
                <div className="flex shrink-0 items-center gap-0.5 overflow-x-auto border-b border-ink-700 bg-ink-900/60 px-1">
                  {openFiles.map((p) => (
                    <div key={p} className={`group flex items-center gap-1 rounded-t border-b-2 px-2 py-1 text-xs ${active === p ? "border-accent bg-ink-950 text-ink-100" : "border-transparent text-ink-400 hover:text-ink-200"}`}>
                      <button className="max-w-[180px] truncate" onClick={() => setActive(p)}>{p.split("/").pop()}</button>
                      {dirty[p] ? <span className="text-warn">•</span> : null}
                      <button className="text-ink-600 hover:text-err" onClick={() => closeTab(p)}>✕</button>
                    </div>
                  ))}
                </div>
                <div className="min-h-0 flex-1">
                  {active ? (
                    loadingFile && contents[active] === undefined ? <div className="flex h-full items-center justify-center"><Spinner /></div> : isImagePath(active) ? (
                      <div className="flex h-full items-center justify-center text-xs text-ink-400">Binary/image file — preview unavailable in the editor.</div>
                    ) : (
                      <Editor
                        height="100%"
                        theme="atlas-dark"
                        language={langFor(active)}
                        value={contents[active] ?? ""}
                        onChange={(v) => {
                          setContents((p) => ({ ...p, [active]: v ?? "" }));
                          setDirty((d) => ({ ...d, [active]: true }));
                        }}
                        beforeMount={(monaco) => { monaco.editor.defineTheme("atlas-dark", ATLAS_THEME as any); }}
                        options={{
                          fontSize: 13, fontFamily: "JetBrains Mono, ui-monospace, monospace", fontLigatures: true,
                          minimap: { enabled: true, scale: 0.8 }, lineNumbersMinChars: 3, renderLineHighlight: "line",
                          scrollBeyondLastLine: false, smoothScrolling: true, padding: { top: 10 },
                          tabSize: 2, automaticLayout: true, inlineSuggest: { enabled: true }, quickSuggestions: true,
                        }}
                      />
                    )
                  ) : null}
                </div>
              </>
            ) : (
              <div className="flex min-h-0 flex-1 items-center justify-center p-6">
                <div className="max-w-md text-center">
                  <Empty title={projectId ? "No file open" : "Choose or create a project"}
                    hint={projectId ? "Select a file from the explorer, or use the agent panel below to generate code for this project." : "Codex works inside a project: a set of files you can edit, search, analyze and run tests against."} />
                  {!projectId ? <button className="btn-primary" onClick={() => setShowNewProject(true)}>Create project</button> : null}
                </div>
              </div>
            )}
          </div>

          {/* Bottom panel */}
          <div className={`shrink-0 border-t border-ink-700 ${bottomOpen ? "" : "hidden"}`}>
            <div className="flex items-center gap-1 bg-ink-900/60 px-1">
              {(["agent", "terminal", "search", "deps"] as const).map((t) => (
                <button key={t} onClick={() => { setBottomTab(t); if (t === "deps") void loadDeps(); }}
                  className={`px-2.5 py-1.5 text-2xs uppercase tracking-wide ${bottomTab === t ? "border-b-2 border-accent text-ink-100" : "text-ink-400 hover:text-ink-200"}`}>
                  {t === "agent" ? "Codex agent" : t}
                </button>
              ))}
              <div className="ml-auto flex items-center gap-1 pr-1">
                {running ? <button className="btn-ghost py-0.5 text-2xs" onClick={() => abortRef.current?.abort()}>Stop</button> : null}
                <button className="rounded px-1.5 text-ink-500 hover:text-ink-200" onClick={() => setBottomOpen(false)} title="Collapse">▾</button>
              </div>
            </div>
            <div className="h-64 overflow-auto bg-ink-950/60 p-2.5">
              {bottomTab === "agent" ? (
                <div className="flex h-full flex-col">
                  <div className="mb-2 flex flex-wrap items-center gap-1">
                    {MODES.map((m) => (
                      <button key={m.id} title={m.hint} onClick={() => setMode(m.id)}
                        className={`rounded border px-2 py-0.5 text-2xs ${mode === m.id ? "border-accent bg-accent/15 text-[#9db9ff]" : "border-ink-700 text-ink-400 hover:text-ink-200"}`}>
                        {m.label}
                      </button>
                    ))}
                    <span className="ml-1 hidden text-2xs text-ink-500 lg:inline">{MODES.find((m) => m.id === mode)?.hint}</span>
                  </div>
                  <div className="flex gap-2">
                    <textarea className="field h-14 flex-1 resize-none py-1.5 text-xs" placeholder="Describe the task for Atlas Codex…" value={task} onChange={(e) => setTask(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void runAgent(); }} />
                    <button className="btn-primary self-stretch px-4" onClick={runAgent} disabled={running || !projectId || !task.trim()}>
                      {running ? <><Spinner className="h-3 w-3" /> Running</> : "Run"}
                    </button>
                  </div>
                  <div className="mt-2 min-h-0 flex-1 overflow-auto font-mono text-2xs">
                    {events.length === 0 ? <p className="py-3 text-ink-500">Agent output appears here. Every action it takes on files and commands is logged — nothing is simulated.</p> : events.map(evRender)}
                  </div>
                </div>
              ) : bottomTab === "terminal" ? (
                <div className="flex h-full flex-col">
                  <div className="flex gap-2">
                    <input className="field flex-1 py-1 font-mono text-xs" value={cmd} onChange={(e) => setCmd(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") void runTerminal(); }} placeholder="npm test" />
                    <button className="btn-outline text-xs" onClick={runTerminal} disabled={termBusy || !projectId}>{termBusy ? "Running…" : "Run"}</button>
                  </div>
                  <pre className="mt-2 min-h-0 flex-1 overflow-auto whitespace-pre-wrap rounded bg-ink-950 p-2 font-mono text-2xs text-ink-300">
                    {termOut || "Commands run in an ephemeral sandbox materialized from this project's files. Changes do not persist back — use the editor or the agent for persistent edits."}
                  </pre>
                </div>
              ) : bottomTab === "search" ? (
                <div className="flex h-full flex-col">
                  <div className="flex gap-2">
                    <input className="field flex-1 py-1 text-xs" placeholder="Semantic + lexical project search" value={searchQ}
                      onChange={(e) => setSearchQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void runSearch(); }} />
                    <button className="btn-outline text-xs" onClick={runSearch} disabled={!projectId}>Search</button>
                  </div>
                  <div className="mt-2 min-h-0 flex-1 overflow-auto text-2xs">
                    {searchRes.length === 0 ? <p className="py-2 text-ink-500">Results include file path, line range, and the matching snippet.</p> : searchRes.map((r, i) => (
                      <button key={i} className="block w-full border-b border-ink-800 py-1.5 text-left hover:bg-ink-900" onClick={() => void openFile(r.path)}>
                        <span className="font-mono text-ink-200">{r.path}:{r.start_line}</span>
                        <span className="ml-2 text-ink-500">score {Number(r.score).toFixed(2)}</span>
                        <pre className="mt-1 whitespace-pre-wrap text-ink-400">{String(r.snippet).slice(0, 240)}</pre>
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="h-full overflow-auto text-2xs">
                  {!deps ? <div className="flex items-center gap-2 py-3 text-ink-500"><Spinner className="h-3 w-3" /> Analyzing imports…</div> : (
                    <>
                      <p className="mb-2 text-ink-400">{deps.graph?.edges?.length || 0} dependency edges across {deps.graph?.nodes?.length || 0} nodes.</p>
                      <table className="w-full">
                        <thead><tr><th className="th">From</th><th className="th">To</th><th className="th">Kind</th></tr></thead>
                        <tbody>
                          {(deps.graph?.edges || []).slice(0, 200).map((e: any, i: number) => (
                            <tr key={i}><td className="td font-mono text-2xs">{e.from}</td><td className="td font-mono text-2xs">{e.to}</td><td className="td">{e.kind || "import"}</td></tr>
                          ))}
                        </tbody>
                      </table>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
          {!bottomOpen ? (
            <button className="shrink-0 border-t border-ink-700 bg-ink-900/60 px-3 py-1 text-left text-2xs text-ink-400 hover:text-ink-200" onClick={() => setBottomOpen(true)}>
              ▴ Show Codex panel
            </button>
          ) : null}
        </div>
      </div>

      <Modal open={showNewProject} onClose={() => setShowNewProject(false)} title="New project">
        <p className="mb-2 text-xs text-ink-400">A project is a workspace of files Codex can edit, index, search and test.</p>
        <input className="field" placeholder="Project name" value={newProjectName} onChange={(e) => setNewProjectName(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") void createProject(); }} />
        <div className="mt-3 flex justify-end gap-2">
          <button className="btn-ghost" onClick={() => setShowNewProject(false)}>Cancel</button>
          <button className="btn-primary" onClick={createProject}>Create</button>
        </div>
      </Modal>

      <Modal open={creating} onClose={() => setCreating(false)} title="New file">
        <input className="field font-mono text-xs" placeholder="src/components/Button.tsx" value={newPath}
          onChange={(e) => setNewPath(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void createFile(); }} />
        <div className="mt-3 flex justify-end gap-2">
          <button className="btn-ghost" onClick={() => setCreating(false)}>Cancel</button>
          <button className="btn-primary" onClick={createFile}>Create file</button>
        </div>
      </Modal>

      <Modal open={Boolean(confirmAsk)} onClose={() => answerConfirm(false)} title="Confirmation required">
        {confirmAsk ? (
          <div className="space-y-3">
            <p className="text-sm text-ink-200">Atlas Codex wants to perform a destructive or production-affecting operation:</p>
            <div className="rounded border border-warn/30 bg-warn/10 p-2.5 font-mono text-2xs text-warn">
              <p className="font-semibold">{confirmAsk.action}</p>
              <p className="mt-1 whitespace-pre-wrap">{confirmAsk.detail}</p>
            </div>
            <p className="text-xs text-ink-400">Nothing is executed until you approve. The agent is paused.</p>
            <div className="flex justify-end gap-2">
              <button className="btn-outline" onClick={() => answerConfirm(false)}>Deny</button>
              <button className="btn-primary" onClick={() => answerConfirm(true)}>Approve and continue</button>
            </div>
          </div>
        ) : null}
      </Modal>

      <Modal open={Boolean(diff)} onClose={() => setDiff(null)} title={diff ? `Diff — ${diff.path}` : ""} wide>
        {diff ? (
          <div className="grid gap-3 md:grid-cols-2">
            <div>
              <p className="label">Before</p>
              <pre className="max-h-[50vh] overflow-auto rounded border border-ink-700 bg-ink-950 p-2 font-mono text-2xs text-err/90">{diff.before || "(new file)"}</pre>
            </div>
            <div>
              <p className="label">After</p>
              <pre className="max-h-[50vh] overflow-auto rounded border border-ink-700 bg-ink-950 p-2 font-mono text-2xs text-ok/90">{diff.after}</pre>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
